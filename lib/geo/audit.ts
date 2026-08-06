/**
 * The orchestrator. Runs the three checks, assembles the report, saves it.
 *
 * Ordering is deliberate: the cheap deterministic checks run first so that a
 * rate-limited or missing AI provider still produces a useful report, and the
 * slow live-engine queries run last.
 *
 * Failure policy: a check that cannot run is recorded as unmeasured, with the
 * reason, and the run continues. The only fatal error is being unable to read the
 * site at all — at that point there is nothing honest to report.
 */

import { parsePage, pickKeyPages, type ParsedPage } from './html';
import { inferIdentity } from './identity';
import { runCrawlability } from './checks/crawlability';
import { runCredibility } from './checks/credibility';
import { runVisibility } from './checks/visibility';
import { buildFindings, buildHeadline, prioritise } from './findings';
import { buildScore } from './scoring';
import { groqConfigured, groqModelInUse } from './providers/groq';
import { renderPage } from './render';
import { saveReport } from './store';
import type { AuditInput, AuditReport, ProgressEvent } from './types';
import { domainOf, mapLimit, normaliseUrl, safeFetch, slugify, uniq } from './util';

export type Emit = (event: ProgressEvent) => void;

const MAX_EXTRA_PAGES = 4;

export async function runAudit(input: AuditInput, emit: Emit): Promise<AuditReport> {
  const started = Date.now();
  const warnings: string[] = [];
  const url = normaliseUrl(input.url);
  const domain = domainOf(url);

  const phase = (id: string, label: string, status: 'start' | 'done' | 'warn', detail?: string) =>
    emit({ type: 'phase', id, label, status, detail });
  const log = (message: string) => emit({ type: 'log', message });

  /* ------------------------------ 1. fetch ------------------------------- */
  phase('fetch', 'Reading the website', 'start');
  log(`Fetching ${url} the way a simple crawler would…`);

  const rawFetch = await safeFetch(url, { timeoutMs: 25_000 });
  let homepage: ParsedPage;
  let rawUsable = rawFetch.status !== null && rawFetch.status < 400 && rawFetch.body.length > 200;

  if (rawUsable) {
    homepage = parsePage(rawFetch.finalUrl, rawFetch.body, rawFetch.headers['x-robots-tag']);
  } else {
    // The plain fetch was refused or empty. Fall back to a browser so the content
    // checks can still run — and record it, because a site that refuses plain
    // HTTP requests is refusing most AI crawlers too.
    log('The plain request did not return a usable page. Trying a full browser…');
    const rendered = await renderPage(url);
    if (!rendered.ok) {
      throw new Error(
        `Could not read ${url}. Plain request: ${rawFetch.status ?? rawFetch.error}. Browser: ${rendered.reason}`,
      );
    }
    homepage = parsePage(rendered.finalUrl, rendered.html);
    warnings.push(
      `A plain HTTP request for the homepage returned ${
        rawFetch.status ?? rawFetch.error
      }, so the content checks below were run against the browser-rendered page instead. Note that most AI crawlers make plain requests like the one that was refused.`,
    );
    rawUsable = false;
  }

  const extraUrls = pickKeyPages(homepage, MAX_EXTRA_PAGES);
  log(
    extraUrls.length
      ? `Also reading ${extraUrls.length} key page(s): ${extraUrls.map((u) => new URL(u).pathname).join(', ')}`
      : 'No other substantial pages were linked from the homepage.',
  );

  const extraPages = (
    await mapLimit(extraUrls, 3, async (pageUrl) => {
      const res = await safeFetch(pageUrl, { timeoutMs: 20_000 });
      if (res.status === null || res.status >= 400 || res.body.length < 200) return null;
      return parsePage(res.finalUrl, res.body, res.headers['x-robots-tag']);
    })
  ).filter((p): p is ParsedPage => p !== null);

  phase('fetch', 'Reading the website', 'done', `${1 + extraPages.length} page(s) read`);

  /* ----------------------------- 2. identity ----------------------------- */
  phase('identity', 'Working out what the business does', 'start');
  const { identity, warnings: identityWarnings } = await inferIdentity({
    url,
    page: homepage,
    extraPages,
    overrides: { businessName: input.businessName, whatTheyDo: input.whatTheyDo, city: input.city },
  });
  warnings.push(...identityWarnings);
  phase(
    'identity',
    'Working out what the business does',
    identityWarnings.length ? 'warn' : 'done',
    `${identity.name}${identity.category ? ` — ${identity.category}` : ''}${identity.location ? `, ${identity.location}` : ''}`,
  );

  /* --------------------------- 3. crawlability --------------------------- */
  phase('crawlability', 'Checking whether AI crawlers can read you', 'start');
  const { result: crawlability, warnings: crawlWarnings } = await runCrawlability({
    url,
    rawFetch,
    rawPage: homepage,
    onLog: log,
  });
  warnings.push(...crawlWarnings);
  const blockedCount = crawlability.bots.filter((b) => b.robots === 'blocked' || b.probe?.blockedAtEdge).length;
  phase(
    'crawlability',
    'Checking whether AI crawlers can read you',
    blockedCount > 0 ? 'warn' : 'done',
    blockedCount > 0 ? `${blockedCount} crawler(s) blocked` : 'all crawlers allowed',
  );

  /* --------------------------- 4. credibility ---------------------------- */
  phase('credibility', 'Scoring how quotable your writing is', 'start');
  const { result: credibility, warnings: credWarnings } = await runCredibility({
    pages: [homepage, ...extraPages],
    identity,
    onLog: log,
  });
  warnings.push(...credWarnings);
  phase('credibility', 'Scoring how quotable your writing is', credWarnings.length ? 'warn' : 'done');

  /* ---------------------------- 5. visibility ---------------------------- */
  phase('visibility', 'Asking live AI engines about the business', 'start');
  let visibility;
  if (input.skipVisibility) {
    visibility = {
      available: false,
      unavailableReason: 'Skipped for this run (skipVisibility was set).',
      engine: 'none',
      engines: [],
      queries: [],
      competitorLeaderboard: [],
      targetCitations: 0,
      manualSpotChecks: [],
    };
    phase('visibility', 'Asking live AI engines about the business', 'warn', 'skipped');
  } else {
    // A citation of the site's final domain must count as a citation of the
    // business, even when the audit was started from a domain that redirects.
    const targetDomains = uniq(
      [domain, domainOf(rawFetch.finalUrl), domainOf(homepage.url), domainOf(homepage.canonical)].filter(Boolean),
    );
    const res = await runVisibility({ url, targetDomains, identity, onLog: log });
    visibility = res.result;
    warnings.push(...res.warnings);
    const scored = visibility.queries.filter((q) => q.status === 'ok' && q.retrieved).length;
    phase(
      'visibility',
      'Asking live AI engines about the business',
      visibility.available ? 'done' : 'warn',
      visibility.available ? `cited on ${visibility.targetCitations} of ${scored} searched answers` : 'not measured',
    );
  }

  /* ------------------------------ 6. assemble ---------------------------- */
  phase('score', 'Scoring and prioritising the fixes', 'start');
  const score = buildScore({ visibility, crawlability, credibility });
  const findings = buildFindings({
    target: { url, domain },
    identity,
    visibility,
    crawlability,
    credibility,
  });
  const priorities = prioritise(findings);
  const headline = buildHeadline({ identity, visibility, crawlability, credibility, findings, overall: score.overall });

  const report: AuditReport = {
    schemaVersion: 2,
    slug: `${slugify(domain)}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}`,
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    input,
    target: { url, domain, finalUrl: rawFetch.finalUrl || url },
    identity,
    score,
    headline,
    visibility,
    crawlability,
    credibility,
    findings,
    priorities,
    limitations: buildLimitations({ visibility, crawlability, pageCount: 1 + extraPages.length, rawUsable }),
    runWarnings: warnings.filter(Boolean),
    providers: [
      ...visibility.engines.map((e) => ({
        name: e.label,
        usedFor: e.used
          ? `Check 1 — put ${e.queriesRun} customer question(s) to this engine and recorded which pages it retrieved. ${e.evidenceMeaning}`
          : `Check 1 — not used on this run. ${e.unavailableReason ?? ''}`,
        model: e.model,
        live: e.used,
      })),
      {
        name: 'Groq (text model)',
        usedFor: 'Business identity, the "could a competitor say this?" judgement, and the rewritten paragraphs',
        model: groqModelInUse(),
        live: groqConfigured(),
      },
      {
        name: 'Playwright (headless Chromium)',
        usedFor: 'Check 2 — comparing what a browser sees against what a plain crawler receives',
        model: 'chromium',
        live: crawlability.renderGap.available,
      },
    ],
  };

  await saveReport(report);
  phase('score', 'Scoring and prioritising the fixes', 'done', `${score.overall}/100 — ${score.band.label}`);
  return report;
}

/**
 * Exported so the rescore endpoint can regenerate it. Like the score and the
 * findings, this is a pure function of what the run observed — nothing here
 * needs the site or an engine to be touched again.
 */
export function buildLimitations(args: {
  visibility: AuditReport['visibility'];
  crawlability: AuditReport['crawlability'];
  pageCount: number;
  rawUsable: boolean;
}): string[] {
  const out: string[] = [];

  // The full engine roster — which ran, which didn't and exactly why — lives in
  // the "What produced this report" panel at the foot of the report. Repeating it
  // here buried the genuine limitations in a wall of provider error messages.
  const used = args.visibility.engines.filter((e) => e.used);
  out.push(
    `Check 1 was run against ${
      used.length === 0 ? 'no engine' : used.map((e) => e.label).join(' and ')
    }. No engine here is ChatGPT or Claude themselves — neither exposes the sources behind a consumer answer through an API. Those are checked by hand where a spot-check file exists for this business, and every hand-recorded result is labelled as such.`,
  );
  out.push(
    'An engine that answers without searching the web is recorded separately and excluded from the score. We observed no retrieval decision in those cases, so treating them as "not visible" would be inventing a result — but the answer still reaches customers, which is why it gets its own finding.',
  );
  out.push(
    'AI answers are not deterministic. The same question can return different sources an hour later, and answers vary by user, location and engine version. Treat a single run as a sample: absence across several questions is meaningful, absence on one is not.',
  );
  out.push(
    'Google publishes an AI-features performance report inside Search Console, but it requires the site owner’s own login. This tool cannot read it, and does not guess at it — check it yourself under Performance → Search type, and compare it with Check 1.',
  );
  out.push(
    `Content quality was judged on ${args.pageCount} page(s) — the homepage plus the most substantial pages linked from it. This is a sample of the site, not a full crawl.`,
  );
  if (args.crawlability.bots.some((b) => b.probe)) {
    out.push(
      'The live crawler probe changes only the name the request gives for itself. Firewalls that verify crawlers by IP address will refuse our test request even when they would accept the real crawler, so a "refused" result is strong evidence rather than proof. Every such finding says how to confirm it in about a minute.',
    );
  }
  out.push(
    'The content weights in Check 3 come from a controlled study run against GPT-3.5-era generative engines and Perplexity in 2023-24 (Aggarwal et al., KDD 2024). It is the best empirical evidence available on what raises citation rates, but it is a strong prior rather than a guarantee about how every current engine behaves.',
  );
  if (!args.crawlability.renderGap.available) {
    out.push(
      `The browser-versus-crawler comparison did not run on this audit (${args.crawlability.renderGap.unavailableReason}), so it is excluded from the score rather than counted as a pass or a fail.`,
    );
  }
  if (!args.rawUsable) {
    out.push(
      'The homepage would not serve a plain HTTP request, so content checks used the browser-rendered page. Where a site refuses plain requests, real AI crawlers are likely being refused too.',
    );
  }
  out.push(
    'llms.txt is deliberately not scored. Google states plainly that Google Search ignores it, and no major engine has confirmed using it. Its status is reported as a footnote so you can see it was checked, not skipped.',
  );

  return out;
}
