/**
 * Check 1 — AI Answer Presence.
 *
 * The only check that measures the outcome rather than a cause. Checks 2 and 3 are
 * hypotheses about *why* a business is invisible; this one observes whether it is.
 *
 * Each planned question is put to every available engine (see providers/engines.ts
 * for why there is more than one and what each is evidence of). Engines that
 * cannot run are recorded with the exact reason and skipped for the rest of the
 * run — never silently treated as "not visible".
 *
 * The outcome ladder, and why the gaps are sized as they are:
 *
 *   cited_top3           1.00  in the answer and among the first sources — the win
 *   cited                0.70  present, but behind competitors in the source list
 *   mentioned_not_cited  0.35  the engine knows your name but used someone else's
 *                              page to describe you: brand recall, no control over
 *                              the description
 *   absent               0.00  the engine searched, and you were not in the answer
 *   no_retrieval           —   the engine did not search. Excluded from the score
 *                              entirely; scoring it as absent would be inventing a
 *                              result we did not observe.
 *
 * The competitor leaderboard is the part owners react to: it names the domains the
 * engine chose instead, ranked by how often.
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  ENGINES,
  EnginePermanentlyUnavailable,
  EngineTransientError,
  type Engine,
  type EngineAnswer,
} from '../providers/engines';
import { buildQuerySet, type PlannedQuery } from '../queries';
import type {
  BusinessIdentity,
  EngineStatus,
  ManualSpotCheck,
  VisibilityOutcome,
  VisibilityQueryResult,
  VisibilityResult,
} from '../types';
import { domainOf, isSameSite, uniq } from '../util';

const POINTS: Record<VisibilityOutcome, number> = {
  cited_top3: 1,
  cited: 0.7,
  mentioned_not_cited: 0.35,
  absent: 0,
  no_retrieval: 0,
};

export async function runVisibility(args: {
  url: string;
  /**
   * Every domain that counts as "this business". Must include the domain the site
   * finally resolves to: gails.co.uk redirects to gails.com, and matching only the
   * typed domain would report the business as absent from answers that cited it.
   */
  targetDomains: string[];
  identity: BusinessIdentity;
  onLog?: (message: string) => void;
}): Promise<{ result: VisibilityResult; warnings: string[] }> {
  const { url, targetDomains, identity, onLog } = args;
  const warnings: string[] = [];
  const manualSpotChecks = await loadManualSpotChecks(url);

  const statuses = new Map<string, EngineStatus>(
    ENGINES.map((e) => [
      e.id,
      {
        id: e.id,
        label: e.label,
        model: e.model(),
        evidenceMeaning: e.evidenceMeaning,
        used: false,
        unavailableReason: e.configured() ? undefined : `No API key configured for ${e.label}.`,
        queriesRun: 0,
      },
    ]),
  );

  // Query the primary engines. Fallbacks exist for the case where nothing is
  // funded — bringing them in alongside a working primary would add minutes of
  // rate-limit waiting for evidence we already have.
  const configured = ENGINES.filter((e) => e.configured());
  const fallbacks = configured.filter((e) => e.tier === 'fallback');
  let active: Engine[] = configured.filter((e) => e.tier === 'primary');
  let fallbacksEngaged = false;
  if (active.length === 0) {
    active = fallbacks;
    fallbacksEngaged = true;
  } else {
    for (const e of fallbacks) {
      const status = statuses.get(e.id);
      if (status) {
        status.unavailableReason = `Not needed — ${active.map((a) => a.label).join(' and ')} answered instead. This engine is a free fallback, used only when no other engine is available.`;
      }
    }
  }

  if (active.length === 0) {
    return {
      warnings: ['No AI engine API key is configured — the live AI visibility test was skipped.'],
      result: {
        available: false,
        unavailableReason:
          'No engine API key was found, so no live AI-engine queries were run. This section is empty rather than estimated — the tool does not guess at visibility.',
        engine: 'none',
        engines: [...statuses.values()],
        queries: [],
        competitorLeaderboard: [],
        targetCitations: 0,
        manualSpotChecks,
      },
    };
  }

  const planned = buildQuerySet(identity);
  const disabled = new Set<string>();
  const results: VisibilityQueryResult[] = [];

  onLog?.(
    `Putting ${planned.length} real customer questions to ${active.length} live AI engine(s). Free-tier rate limits mean this runs one query at a time.`,
  );

  // Last call time per engine, so the required gap is respected across the whole
  // query set rather than only inside a single retry.
  const lastCallAt = new Map<string, number>();

  for (const [index, plan] of planned.entries()) {
    for (const engine of active) {
      if (disabled.has(engine.id)) continue;

      const since = Date.now() - (lastCallAt.get(engine.id) ?? 0);
      const wait = engine.minIntervalMs - since;
      if (lastCallAt.has(engine.id) && wait > 0) {
        onLog?.(`Waiting ${Math.ceil(wait / 1000)}s for ${engine.label}'s rate-limit window to reset…`);
        await sleep(wait);
      }

      onLog?.(`[${index + 1}/${planned.length}] ${engine.label}: “${plan.query}”`);
      lastCallAt.set(engine.id, Date.now());

      const outcome = await askWithRetry(engine, plan.query, onLog);
      lastCallAt.set(engine.id, Date.now());

      if (outcome.kind === 'permanent') {
        disabled.add(engine.id);
        const status = statuses.get(engine.id);
        if (status) status.unavailableReason = outcome.message;
        warnings.push(`${engine.label} could not be used: ${outcome.message}`);
        onLog?.(`${engine.label} is unavailable — ${outcome.message.slice(0, 120)}`);
        continue;
      }

      if (outcome.kind === 'error') {
        warnings.push(`${engine.label} failed on “${plan.query}”: ${outcome.message}`);
        results.push(errorResult(plan, engine, outcome.message));
        continue;
      }

      const status = statuses.get(engine.id);
      if (status) {
        status.used = true;
        status.model = outcome.answer.model;
        status.queriesRun += 1;
        status.unavailableReason = undefined;
      }
      results.push(classify(plan, outcome.answer, targetDomains, identity));
    }

    // Every funded engine turned out to be unusable. Bring in the free fallback
    // rather than returning an empty check.
    if (!fallbacksEngaged && fallbacks.length > 0 && active.every((e) => disabled.has(e.id))) {
      onLog?.('Every primary engine is unavailable — falling back to the free engine.');
      active = fallbacks;
      fallbacksEngaged = true;
      for (const e of fallbacks) {
        const status = statuses.get(e.id);
        if (status) status.unavailableReason = undefined;
      }
    }
  }

  const scorable = results.filter((r) => r.status === 'ok' && r.retrieved);
  const engines = [...statuses.values()];

  if (scorable.length === 0) {
    const reasons = engines
      .filter((e) => !e.used && e.unavailableReason)
      .map((e) => `${e.label}: ${e.unavailableReason}`)
      .join(' ');
    const noneRetrieved = results.some((r) => r.status === 'ok' && !r.retrieved);
    return {
      warnings,
      result: {
        available: false,
        unavailableReason: noneRetrieved
          ? 'Every engine answered from model memory without searching the web, so no retrieval decision was observed. There is nothing here to score, and guessing would be worse than saying so.'
          : `No engine produced a usable result. ${reasons}`,
        engine: 'none',
        engines,
        queries: results,
        competitorLeaderboard: [],
        targetCitations: 0,
        manualSpotChecks,
      },
    };
  }

  return {
    warnings,
    result: {
      available: true,
      engine: engines
        .filter((e) => e.used)
        .map((e) => `${e.label} (${e.model})`)
        .join(' + '),
      engines,
      queries: results,
      competitorLeaderboard: buildLeaderboard(scorable),
      targetCitations: scorable.filter((r) => r.outcome === 'cited' || r.outcome === 'cited_top3').length,
      manualSpotChecks,
    },
  };
}

/* -------------------------------------------------------------------------- */

type AskOutcome =
  | { kind: 'ok'; answer: EngineAnswer }
  | { kind: 'error'; message: string }
  | { kind: 'permanent'; message: string };

/**
 * One patient retry on a transient failure, honouring the engine's own wait hint.
 * Free tiers rate-limit per minute and a swallowed 429 would read as "not
 * visible", which is the single most damaging thing this tool could get wrong.
 */
async function askWithRetry(engine: Engine, query: string, onLog?: (m: string) => void): Promise<AskOutcome> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return { kind: 'ok', answer: await engine.ask(query) };
    } catch (err) {
      if (err instanceof EnginePermanentlyUnavailable) {
        return { kind: 'permanent', message: err.message };
      }
      if (err instanceof EngineTransientError && attempt === 0) {
        onLog?.(`Rate limited — waiting ${Math.round(err.retryAfterMs / 1000)}s before retrying.`);
        await sleep(err.retryAfterMs);
        continue;
      }
      return { kind: 'error', message: err instanceof Error ? err.message : String(err) };
    }
  }
  return { kind: 'error', message: 'Retry exhausted.' };
}

function classify(
  plan: PlannedQuery,
  answer: EngineAnswer,
  targetDomains: string[],
  identity: BusinessIdentity,
): VisibilityQueryResult {
  const isTargetSource = (s: EngineAnswer['sources'][number]) =>
    targetDomains.some((d) => isSameSite(s.url, d) || isSameSite(s.domain, d));

  const sources = answer.sources.map((s) => ({
    url: s.url,
    domain: s.domain,
    title: s.title,
    position: s.position,
    isTarget: isTargetSource(s),
  }));

  const targetPositions = sources.filter((s) => s.isTarget).map((s) => s.position);
  const mentioned = mentionsBusiness(answer.text, identity.name, targetDomains);

  let outcome: VisibilityOutcome;
  if (!answer.retrieved) outcome = 'no_retrieval';
  else if (targetPositions.length > 0 && Math.min(...targetPositions) <= 3) outcome = 'cited_top3';
  else if (targetPositions.length > 0) outcome = 'cited';
  else if (mentioned) outcome = 'mentioned_not_cited';
  else outcome = 'absent';

  return {
    query: plan.query,
    tier: plan.tier,
    rationale: plan.rationale,
    engine: answer.engineLabel,
    engineId: answer.engineId,
    model: answer.model,
    status: 'ok',
    answer: answer.text,
    engineSearches: answer.searches,
    retrieved: answer.retrieved,
    sources,
    outcome,
    points: POINTS[outcome],
    competitorDomains: uniq(sources.filter((s) => !s.isTarget).map((s) => s.domain)).filter(
      (d) => d && d !== 'unknown',
    ),
  };
}

function errorResult(plan: PlannedQuery, engine: Engine, message: string): VisibilityQueryResult {
  return {
    query: plan.query,
    tier: plan.tier,
    rationale: plan.rationale,
    engine: engine.label,
    engineId: engine.id,
    model: engine.model(),
    status: 'error',
    error: message,
    answer: '',
    engineSearches: [],
    retrieved: false,
    sources: [],
    outcome: 'absent',
    points: 0,
    competitorDomains: [],
  };
}

/**
 * Did the answer name the business even though it cited nobody's page for it?
 * Requires a reasonably distinctive name, so a business called "The Kitchen"
 * doesn't match every answer that mentions a kitchen.
 */
function mentionsBusiness(answerText: string, name: string, targetDomains: string[]): boolean {
  const haystack = answerText.toLowerCase();
  for (const domain of targetDomains) {
    const d = domainOf(domain.startsWith('http') ? domain : `https://${domain}`);
    if (d && haystack.includes(d)) return true;
    const brandRoot = d.split('.')[0];
    if (brandRoot.length >= 6 && haystack.includes(brandRoot)) return true;
  }
  const needle = name.trim().toLowerCase();
  return needle.length >= 5 && haystack.includes(needle);
}

function buildLeaderboard(results: VisibilityQueryResult[]) {
  const tally = new Map<string, { citations: number; queries: string[] }>();
  for (const r of results) {
    for (const domain of uniq(r.competitorDomains)) {
      const entry = tally.get(domain) ?? { citations: 0, queries: [] };
      entry.citations += 1;
      if (!entry.queries.includes(r.query)) entry.queries.push(r.query);
      tally.set(domain, entry);
    }
  }
  return [...tally.entries()]
    .map(([domain, v]) => ({ domain, ...v }))
    .sort((a, b) => b.citations - a.citations)
    .slice(0, 12);
}

/**
 * Hand-recorded checks against engines with no free API that returns sources
 * (ChatGPT, Claude, Perplexity in their own apps). These are typed into
 * `manual-checks/<domain>.json` by a human and labelled as hand-recorded
 * everywhere they appear. Nothing here is generated; an absent file means an
 * absent section.
 */
async function loadManualSpotChecks(url: string): Promise<ManualSpotCheck[]> {
  const domain = domainOf(url);
  if (!domain) return [];
  const file = path.join(process.cwd(), 'manual-checks', `${domain}.json`);
  try {
    const raw = await readFile(file, 'utf8');
    const parsed = JSON.parse(raw) as { checks?: ManualSpotCheck[] } | ManualSpotCheck[];
    const checks = Array.isArray(parsed) ? parsed : (parsed.checks ?? []);
    return checks.filter((c) => c && typeof c.query === 'string');
  } catch {
    return [];
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
