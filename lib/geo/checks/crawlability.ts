/**
 * Check 2 — AI Crawlability.
 *
 * Answers: can each AI engine physically fetch and read this page?
 *
 * Three layers, because a site can pass one and fail the next:
 *   1. robots.txt      — did the site *ask* AI crawlers to stay out?
 *   2. the live edge    — does the CDN/firewall refuse them regardless?
 *   3. rendering        — is the content there at all without a JS engine?
 *
 * Layer 2 is the one businesses never check. robots.txt can say "allowed" while
 * Cloudflare's "Block AI bots" toggle returns 403 to every AI crawler. The site
 * owner has no way to see this from the outside.
 */

import robotsParser from 'robots-parser';
import { BOTS, GOOGLEBOT, detectEdgeVendor, type BotSpec } from '../bots';
import { hasNoindex, parsePage, type ParsedPage } from '../html';
import type { BotVerdict, CrawlabilityResult, RenderGap } from '../types';
import { countWords, mapLimit, safeFetch, truncate, type FetchResult } from '../util';
import { renderPage } from '../render';

export type CrawlabilityInputs = {
  url: string;
  /** The plain-HTTP fetch of the homepage, already done by the orchestrator. */
  rawFetch: FetchResult;
  rawPage: ParsedPage;
  onLog?: (message: string) => void;
};

export async function runCrawlability({
  url,
  rawFetch,
  rawPage,
  onLog,
}: CrawlabilityInputs): Promise<{ result: CrawlabilityResult; warnings: string[] }> {
  const warnings: string[] = [];
  const origin = new URL(url).origin;

  /* ------------------------------ layer 1: robots ------------------------- */
  onLog?.('Reading robots.txt…');
  const robotsUrl = `${origin}/robots.txt`;
  const robotsRes = await safeFetch(robotsUrl, { timeoutMs: 12_000 });
  const robotsBody = robotsRes.status === 200 && looksLikeRobotsTxt(robotsRes.body) ? robotsRes.body : null;
  if (robotsRes.status === 200 && !robotsBody) {
    warnings.push(`${robotsUrl} returned 200 but the body is not a robots.txt file (likely an HTML 404 page).`);
  }
  const robots = robotsBody ? robotsParser(robotsUrl, robotsBody) : null;
  const robotsLines = robotsBody ? robotsBody.split(/\r?\n/) : [];

  const verdictFor = (spec: BotSpec): Pick<BotVerdict, 'robots' | 'robotsRule'> => {
    if (!robots) return { robots: 'no-robots-file' };
    const allowed = robots.isAllowed(url, spec.token);
    const lineNo = robots.getMatchingLineNumber(url, spec.token);
    const rule = lineNo > 0 ? robotsLines[lineNo - 1]?.trim() : undefined;
    return { robots: allowed === false ? 'blocked' : 'allowed', robotsRule: rule || undefined };
  };

  /* --------------------------- layer 2: live probe ------------------------ */
  // Baseline: what does a normal browser get? Everything is judged against this.
  const browserStatus = rawFetch.status;
  const probeTargets = BOTS.filter((b) => b.probe && b.userAgent);
  onLog?.(`Sending ${probeTargets.length} live requests, each identifying as a real AI crawler…`);

  const probes = await mapLimit(probeTargets, 3, async (spec) => {
    const res = await safeFetch(url, { userAgent: spec.userAgent, timeoutMs: 15_000 });
    return { spec, res };
  });

  const probeByToken = new Map<string, (typeof probes)[number]>();
  for (const p of probes) probeByToken.set(p.spec.token, p);

  // Detect the CDN from whichever response carried the most headers. Checking the
  // refused responses matters: a WAF block page often reveals the vendor that the
  // successful origin response does not.
  const edgeVendor =
    detectEdgeVendor(rawFetch.headers) ?? probes.map((p) => detectEdgeVendor(p.res.headers)).find(Boolean) ?? null;

  const bots: BotVerdict[] = BOTS.map((spec) => {
    const base: BotVerdict = {
      bot: spec.token,
      operator: spec.operator,
      purpose: spec.purpose,
      affects: spec.affects,
      ...verdictFor(spec),
    };
    const probe = probeByToken.get(spec.token);
    if (probe) {
      const { res } = probe;
      const blockedAtEdge =
        browserStatus !== null &&
        browserStatus >= 200 &&
        browserStatus < 400 &&
        (res.status === null || res.status >= 400);
      base.probe = {
        status: res.status,
        blockedAtEdge,
        server: res.headers.server,
        note: blockedAtEdge
          ? `A browser got HTTP ${browserStatus} but a request identifying as ${spec.token} got ${res.status ?? res.error}.`
          : `Request as ${spec.token} got HTTP ${res.status} — same as a browser.`,
      };
    }
    return base;
  });

  const googlebotRobots = verdictFor(GOOGLEBOT);
  const noindex = hasNoindex([
    ...rawPage.robotsDirectives,
    ...(rawFetch.headers['x-robots-tag'] ? [`X-Robots-Tag: ${rawFetch.headers['x-robots-tag']}`] : []),
  ]);

  /* --------------------------- layer 3: render gap ------------------------ */
  onLog?.('Loading the page in a real browser to compare against the raw HTML…');
  const rendered = await renderPage(url);
  let renderGap: RenderGap;
  if (!rendered.ok) {
    warnings.push(`Rendered-page comparison unavailable: ${rendered.reason}`);
    renderGap = {
      available: false,
      unavailableReason: rendered.reason,
      rawWords: rawPage.wordCount,
      renderedWords: 0,
      parity: 1,
      missingFromRaw: [],
      rawSample: truncate(rawPage.text, 400),
      renderedSample: '',
    };
  } else {
    const renderedPage = parsePage(rendered.finalUrl, rendered.html);
    renderGap = buildRenderGap(rawPage, renderedPage);
  }

  /* ------------------------------- llms.txt ------------------------------- */
  // Informational only. Google states plainly that it ignores llms.txt, so this
  // is never scored — it just stops the report looking like it forgot to look.
  const llmsUrl = `${origin}/llms.txt`;
  const llmsRes = await safeFetch(llmsUrl, { timeoutMs: 8_000 });
  const llmsPresent = llmsRes.status === 200 && !/<html/i.test(llmsRes.body.slice(0, 200));

  return {
    warnings,
    result: {
      robotsTxt: { url: robotsUrl, status: robotsRes.status, body: robotsBody },
      contentSignals: parseContentSignals(robotsBody),
      edgeVendor,
      bots,
      google: {
        googlebotAllowed: googlebotRobots.robots !== 'blocked',
        httpStatus: rawFetch.status,
        hasTitle: rawPage.title.length > 0,
        title: rawPage.title,
        hasMetaDescription: rawPage.metaDescription.length > 0,
        metaDescription: rawPage.metaDescription,
        noindex: noindex.noindex,
        noindexSource: noindex.source,
        canonical: rawPage.canonical || undefined,
      },
      renderGap,
      llmsTxt: { present: llmsPresent, url: llmsUrl, status: llmsRes.status },
    },
  };
}

function buildRenderGap(raw: ParsedPage, rendered: ParsedPage): RenderGap {
  const rawWords = raw.wordCount;
  const renderedWords = rendered.wordCount;
  const parity = renderedWords > 0 ? Math.min(1, rawWords / renderedWords) : 1;

  const rawHaystack = `${raw.text} ${raw.html}`.toLowerCase();
  // Phone numbers are written inconsistently ("+44 20 4546 8184" in a tel: link,
  // "020 4546 8184" in the text). Comparing the raw strings reported three phone
  // numbers as "missing from the HTML" when they were present in a different
  // format, so digits are compared instead.
  const rawDigits = rawHaystack.replace(/\D/g, '');
  const missingFromRaw: { fact: string; value: string }[] = [];

  const check = (fact: string, values: string[]) => {
    for (const value of values.slice(0, 3)) {
      const needle = value.toLowerCase().trim();
      if (needle.length < 4) continue;
      if (!rawHaystack.includes(needle)) missingFromRaw.push({ fact, value });
    }
  };

  const checkDigits = (fact: string, values: string[]) => {
    for (const value of values.slice(0, 3)) {
      const digits = value.replace(/\D/g, '').slice(-9);
      if (digits.length < 9) continue;
      if (!rawDigits.includes(digits)) missingFromRaw.push({ fact, value });
    }
  };

  if (rendered.title && !raw.title) missingFromRaw.push({ fact: 'Page title', value: rendered.title });
  checkDigits('Phone number', rendered.keyFacts.phones);
  check('Email address', rendered.keyFacts.emails);
  check('Price', rendered.keyFacts.prices);
  check('Main heading', rendered.headings.filter((h) => h.level === 1).map((h) => h.text));

  // A body paragraph missing from the raw HTML is the clearest possible proof
  // that the words only exist after JavaScript runs.
  const longest = [...rendered.paragraphs].sort((a, b) => b.length - a.length)[0];
  if (longest) {
    const probe = longest.slice(0, 60).toLowerCase();
    if (probe.length > 30 && !rawHaystack.includes(probe)) {
      missingFromRaw.push({ fact: 'Body text', value: truncate(longest, 220) });
    }
  }

  return {
    available: true,
    rawWords,
    renderedWords,
    parity,
    missingFromRaw: missingFromRaw.slice(0, 6),
    rawSample: truncate(raw.text, 400) || '(the raw HTML contained no readable text)',
    renderedSample: truncate(rendered.text, 400),
  };
}

/**
 * Parse Cloudflare's `Content-Signal` robots.txt extension.
 *
 * Worth reading because it is deployed at scale by default and says something a
 * Disallow rule does not: `ai-input=no` is a site declaring it does not want to
 * appear in AI-generated answers, which is a business decision an owner may not
 * know their CDN made for them. Ignoring it would mean missing the one line that
 * explains why a technically-crawlable site still asks not to be quoted.
 */
function parseContentSignals(body: string | null): CrawlabilityResult['contentSignals'] {
  const empty = { present: false, cdnManaged: false };
  if (!body) return empty;

  const cdnManaged = /BEGIN Cloudflare Managed content|END Cloudflare Managed Content/i.test(body);

  // Track which user-agent group each directive falls under; the wildcard group is
  // the one that describes the site's general position.
  let currentGroup = '*';
  let best: { raw: string; group: string; value: string } | null = null;

  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const ua = trimmed.match(/^user-agent\s*:\s*(.+)$/i);
    if (ua) {
      currentGroup = ua[1].trim();
      continue;
    }
    const signal = trimmed.match(/^content-signal\s*:\s*(.+)$/i);
    if (signal) {
      const candidate = { raw: trimmed, group: currentGroup, value: signal[1] };
      // Prefer the wildcard group's declaration if there is one.
      if (!best || currentGroup === '*') best = candidate;
    }
  }

  if (!best) return { ...empty, cdnManaged };

  const pairs = new Map<string, string>();
  for (const part of best.value.split(',')) {
    const [k, v] = part.split('=').map((s) => s?.trim().toLowerCase());
    if (k && v) pairs.set(k, v);
  }
  const yesNo = (v?: string) => (v === 'yes' || v === 'no' ? v : undefined);

  return {
    present: true,
    raw: best.raw,
    group: best.group,
    cdnManaged,
    search: yesNo(pairs.get('search')),
    aiInput: yesNo(pairs.get('ai-input')),
    aiTrain: yesNo(pairs.get('ai-train')),
    use: pairs.get('use'),
  };
}

function looksLikeRobotsTxt(body: string): boolean {
  const head = body.slice(0, 4000);
  if (/<!doctype html|<html[\s>]/i.test(head)) return false;
  return /^\s*(user-agent|sitemap|allow|disallow|crawl-delay)\s*:/im.test(head) || countWords(head) === 0;
}
