/**
 * The score.
 *
 * Two rules this file exists to enforce:
 *
 *  1. Every number carries the arithmetic that produced it, in a `math` string
 *     that is printed next to it. There is no 73/100 without a shown sum.
 *  2. A check that could not be run is marked `unavailable` and its weight is
 *     redistributed — it never silently scores zero. Scoring a missing Gemini key
 *     as "not visible in AI search" would be a fabricated finding.
 *
 * Top-level weights, and the reasoning:
 *
 *   AI Answer Presence   45%  The only direct observation of the outcome. It
 *                             gets the largest share because it is evidence
 *                             rather than inference — but not a majority, because
 *                             one engine's grounding is a sample, not the truth.
 *   AI Crawlability      30%  A gate, not a gradient: fail it and presence cannot
 *                             be fixed by any amount of good writing. It also
 *                             carries hard caps (see `CAPS`).
 *   Citation-Worthiness  25%  The lever with the slowest feedback loop, and the
 *                             one measured on a 2023-24-era study rather than
 *                             observed live. Weighted lowest for that reason.
 */

import { RETRIEVAL_BOTS, TRAINING_BOTS } from './bots';
import type {
  BotVerdict,
  CrawlabilityResult,
  CredibilityResult,
  ScoreBreakdown,
  ScoreCap,
  ScoreComponent,
  VisibilityResult,
} from './types';
import { clamp, round } from './util';

const TOP_WEIGHTS = { visibility: 0.45, crawlability: 0.3, credibility: 0.25 };

const BANDS: { min: number; label: string; description: string }[] = [
  { min: 80, label: 'Strong', description: 'AI engines can read you and do cite you. Protect this and keep the content fresh.' },
  { min: 60, label: 'Competitive', description: 'You show up, but not reliably, and not for every question that matters.' },
  { min: 40, label: 'Inconsistent', description: 'You appear for some questions and vanish for others — usually the ones that bring new customers.' },
  { min: 20, label: 'Barely present', description: 'AI engines mostly answer questions about your market without you in the answer.' },
  { min: 0, label: 'Invisible', description: 'For practical purposes you do not exist inside AI answers. Everything below is fixable.' },
];

/* -------------------------------------------------------------------------- */
/* Check 1 — visibility                                                        */
/* -------------------------------------------------------------------------- */

const TIER_WEIGHTS = { discovery: 0.5, brand: 0.3, comparison: 0.2 };

const TIER_MEANING = {
  discovery: 'Questions where nobody types your name. This is where new customers come from.',
  brand: 'Questions where the customer already knows your name. Failing here is an emergency.',
  comparison: 'Shortlist and pricing questions — the moment a buyer decides between you and someone else.',
};

export function scoreVisibility(v: VisibilityResult): ScoreComponent {
  if (!v.available) {
    return {
      id: 'visibility',
      label: 'AI Answer Presence',
      score: 0,
      weight: TOP_WEIGHTS.visibility,
      detail: 'Whether live AI engines actually cite you when asked questions your customers ask.',
      math: 'Not measured.',
      unavailable: { reason: v.unavailableReason ?? 'Not measured.', excludedFromScore: true },
    };
  }

  // Only queries where the engine actually retrieved something can be scored.
  // A memory-only answer tells us nothing about citability, so counting it as
  // "absent" would manufacture a result.
  const ok = v.queries.filter((q) => q.status === 'ok' && q.retrieved);
  const memoryOnly = v.queries.filter((q) => q.status === 'ok' && !q.retrieved);
  const subComponents: ScoreComponent[] = [];
  let weightUsed = 0;
  let weighted = 0;

  for (const tier of ['discovery', 'brand', 'comparison'] as const) {
    const inTier = ok.filter((q) => q.tier === tier);
    if (inTier.length === 0) continue;
    const points = inTier.reduce((s, q) => s + q.points, 0);
    const score = round((points / inTier.length) * 100);
    const weight = TIER_WEIGHTS[tier];
    weightUsed += weight;
    weighted += score * weight;
    subComponents.push({
      id: `visibility-${tier}`,
      label: `${tier[0].toUpperCase()}${tier.slice(1)} questions`,
      score,
      weight,
      detail: TIER_MEANING[tier],
      math: `${inTier
        .map((q) => `“${q.query.slice(0, 46)}${q.query.length > 46 ? '…' : ''}” → ${OUTCOME_LABEL[q.outcome]} (${q.points})`)
        .join('; ')}. Total ${round(points, 2)} of ${inTier.length} possible = ${score}/100.`,
    });
  }

  const score = weightUsed > 0 ? round(weighted / weightUsed) : 0;
  const failed = v.queries.filter((q) => q.status === 'error').length;

  return {
    id: 'visibility',
    label: 'AI Answer Presence',
    score,
    weight: TOP_WEIGHTS.visibility,
    detail: 'Whether live AI engines actually cite you when asked questions your customers ask.',
    math: `${subComponents
      .map((s) => `${s.label} ${s.score} × ${s.weight}`)
      .join(' + ')} ÷ ${round(weightUsed, 2)} = ${score}/100. Scored over ${ok.length} answer(s) where the engine actually searched the web.${
      memoryOnly.length > 0
        ? ` ${memoryOnly.length} answer(s) were written from model memory with no search and are excluded — see the finding about that below.`
        : ''
    }${failed > 0 ? ` ${failed} query(s) errored and were excluded.` : ''}`,
    subComponents,
  };
}

const OUTCOME_LABEL: Record<string, string> = {
  cited_top3: 'cited in the top 3 sources',
  cited: 'cited further down',
  mentioned_not_cited: 'named but not cited',
  absent: 'absent',
  no_retrieval: 'engine did not search',
};

/* -------------------------------------------------------------------------- */
/* Check 2 — crawlability                                                      */
/* -------------------------------------------------------------------------- */

/** Per-bot access score: 1 allowed, 0.15 allowed-but-refused-live, 0 blocked. */
function botAccess(v: BotVerdict): { value: number; why: string } {
  if (v.robots === 'blocked') {
    return { value: 0, why: `blocked by robots.txt (${v.robotsRule ?? 'rule matched'})` };
  }
  if (v.probe?.blockedAtEdge) {
    return { value: 0.15, why: `robots.txt allows it, but the live request was refused with HTTP ${v.probe.status ?? 'no response'}` };
  }
  return { value: 1, why: v.robots === 'no-robots-file' ? 'no robots.txt, so nothing is blocked' : 'allowed' };
}

export function scoreCrawlability(c: CrawlabilityResult): ScoreComponent {
  const byToken = new Map(c.bots.map((b) => [b.bot, b]));

  /* a) retrieval crawlers — can an engine fetch you to cite you today? */
  const retrievalRows = RETRIEVAL_BOTS.map((spec) => {
    const verdict = byToken.get(spec.token);
    const access = verdict ? botAccess(verdict) : { value: 1, why: 'not evaluated' };
    return { spec, access };
  });
  const retrievalWeight = retrievalRows.reduce((s, r) => s + r.spec.weight, 0);
  const retrievalEarned = retrievalRows.reduce((s, r) => s + r.spec.weight * r.access.value, 0);
  const retrievalScore = round((retrievalEarned / retrievalWeight) * 100);
  const retrievalBlocked = retrievalRows.filter((r) => r.access.value < 1);

  /* b) Google index eligibility — the gate for AI Overviews and AI Mode */
  const g = c.google;
  const googleChecks = [
    { label: 'Googlebot allowed in robots.txt', pass: g.googlebotAllowed, weight: 4 },
    { label: 'Homepage returns a success status', pass: g.httpStatus !== null && g.httpStatus >= 200 && g.httpStatus < 400, weight: 3 },
    { label: 'Not marked "noindex"', pass: !g.noindex, weight: 3 },
    { label: 'Has a page title', pass: g.hasTitle, weight: 1 },
    { label: 'Has a meta description', pass: g.hasMetaDescription, weight: 0.5 },
  ];
  const googleWeight = googleChecks.reduce((s, x) => s + x.weight, 0);
  const googleScore = round((googleChecks.reduce((s, x) => s + (x.pass ? x.weight : 0), 0) / googleWeight) * 100);

  /* c) readable without JavaScript */
  let renderScore = 100;
  let renderMath: string;
  let renderUnavailable: ScoreComponent['unavailable'];
  if (!c.renderGap.available) {
    renderMath = `Not measured: ${c.renderGap.unavailableReason ?? 'unknown reason'}`;
    renderUnavailable = { reason: c.renderGap.unavailableReason ?? 'unknown reason', excludedFromScore: true };
    renderScore = 0;
  } else {
    const parityScore = round(c.renderGap.parity * 100);
    const factPenalty = Math.min(40, c.renderGap.missingFromRaw.length * 10);
    renderScore = clamp(parityScore - factPenalty);
    renderMath = `Plain HTTP fetch saw ${c.renderGap.rawWords.toLocaleString()} words; a real browser saw ${c.renderGap.renderedWords.toLocaleString()}. Parity ${round(c.renderGap.parity * 100)}%, minus ${factPenalty} for ${c.renderGap.missingFromRaw.length} key fact(s) missing from the raw HTML = ${renderScore}/100.`;
  }

  /* d) training crawlers — long-term brand memory, deliberately low weight */
  const trainingRows = TRAINING_BOTS.map((spec) => {
    const verdict = byToken.get(spec.token);
    return { spec, access: verdict ? botAccess(verdict) : { value: 1, why: 'not evaluated' } };
  });
  const trainingWeight = trainingRows.reduce((s, r) => s + r.spec.weight, 0);
  const trainingScore = round((trainingRows.reduce((s, r) => s + r.spec.weight * r.access.value, 0) / trainingWeight) * 100);

  const subComponents: ScoreComponent[] = [
    {
      id: 'crawl-retrieval',
      label: 'Retrieval crawlers can fetch you',
      score: retrievalScore,
      weight: 0.5,
      detail: 'These are the crawlers that fetch your page so an engine can quote it in an answer right now. Blocking one makes you uncitable in that product.',
      math: `Weighted across ${retrievalRows.length} retrieval crawlers: ${round(retrievalEarned, 2)} of ${retrievalWeight} possible = ${retrievalScore}/100.${
        retrievalBlocked.length
          ? ` Losses: ${retrievalBlocked.map((r) => `${r.spec.token} (${r.access.why})`).join(', ')}.`
          : ' All allowed.'
      }`,
    },
    {
      id: 'crawl-google',
      label: 'Eligible for Google AI Overviews',
      score: googleScore,
      weight: 0.25,
      detail: 'Google’s AI Overviews and AI Mode read the normal Search index, so the requirement is ordinary indexability — not a separate AI file.',
      math: `${googleChecks.map((x) => `${x.label}: ${x.pass ? 'pass' : 'FAIL'} (${x.weight})`).join('; ')} = ${googleScore}/100.`,
    },
    {
      id: 'crawl-render',
      label: 'Readable without JavaScript',
      score: renderScore,
      weight: 0.2,
      detail: 'Google renders JavaScript. The other AI crawlers are much less reliable at it, so content that only appears after scripts run is content they may never see.',
      math: renderMath,
      unavailable: renderUnavailable,
    },
    {
      id: 'crawl-training',
      label: 'Training crawlers allowed',
      score: trainingScore,
      weight: 0.05,
      detail: 'Affects whether future models remember your brand at all. Blocking these is a legitimate choice, so it barely moves the score.',
      math: `Weighted across ${trainingRows.length} training crawlers = ${trainingScore}/100.`,
    },
  ];

  const usable = subComponents.filter((s) => !s.unavailable?.excludedFromScore);
  const weightUsed = usable.reduce((s, x) => s + x.weight, 0);
  const score = round(usable.reduce((s, x) => s + x.score * x.weight, 0) / weightUsed);

  return {
    id: 'crawlability',
    label: 'AI Crawlability',
    score,
    weight: TOP_WEIGHTS.crawlability,
    detail: 'Whether AI engines can physically fetch and read your pages at all.',
    math: `${usable.map((s) => `${s.label} ${s.score} × ${s.weight}`).join(' + ')}${
      weightUsed < 1 ? ` ÷ ${round(weightUsed, 2)} (one part could not be measured)` : ''
    } = ${score}/100.`,
    subComponents,
  };
}

/* -------------------------------------------------------------------------- */
/* Check 3 — citation-worthiness                                               */
/* -------------------------------------------------------------------------- */

/**
 * Weights track the effect sizes reported in Aggarwal et al. (KDD 2024) for each
 * technique's impact on citation share, with one addition: `specificity` comes
 * from Google's own guidance that unique, non-commodity content is the strongest
 * lever for AI features. Readability is a proxy for the paper's "fluency
 * optimisation" and is weighted below the three it measured directly.
 */
const CONTENT_WEIGHTS: Record<string, { weight: number; basis: string }> = {
  quotations: { weight: 0.24, basis: 'Quotation Addition, the largest single effect in the paper (+25-40% visibility)' },
  statistics: { weight: 0.23, basis: 'Statistics Addition (+24-37%)' },
  citations: { weight: 0.21, basis: 'Cite Sources (+22-30%, and largest for lower-ranked sites)' },
  specificity: { weight: 0.19, basis: 'Google Search Central: non-commodity, unique-point-of-view content' },
  readability: { weight: 0.13, basis: 'Fluency Optimisation (+15-30%); Flesch is an admitted proxy for it' },
};

export function scoreCredibility(c: CredibilityResult): ScoreComponent {
  const subComponents: ScoreComponent[] = c.signals.map((s) => ({
    id: `content-${s.id}`,
    label: s.label,
    score: s.score,
    weight: CONTENT_WEIGHTS[s.id]?.weight ?? 0.1,
    detail: CONTENT_WEIGHTS[s.id]?.basis ?? '',
    math: s.math,
  }));

  subComponents.push({
    id: 'content-specificity',
    label: 'Says something only you could say',
    score: c.commodityVerdict.available ? c.commodityVerdict.specificityScore : 0,
    weight: CONTENT_WEIGHTS.specificity.weight,
    detail: CONTENT_WEIGHTS.specificity.basis,
    math: c.commodityVerdict.available
      ? `Language-model judgement over ${Math.max(c.commodityVerdict.genericClaims.length + c.commodityVerdict.firstHandClaims.length, 1)} quoted passages from your own copy → ${c.commodityVerdict.specificityScore}/100. ${c.commodityVerdict.reasoning}`
      : `Not measured: ${c.commodityVerdict.unavailableReason ?? 'unknown reason'}`,
    unavailable: c.commodityVerdict.available
      ? undefined
      : { reason: c.commodityVerdict.unavailableReason ?? 'unknown reason', excludedFromScore: true },
  });

  const usable = subComponents.filter((s) => !s.unavailable?.excludedFromScore);
  const weightUsed = usable.reduce((s, x) => s + x.weight, 0);
  const gross = round(usable.reduce((s, x) => s + x.score * x.weight, 0) / weightUsed);
  const score = clamp(gross - c.stuffing.penalty);

  return {
    id: 'credibility',
    label: 'Citation-Worthiness',
    score,
    weight: TOP_WEIGHTS.credibility,
    detail: 'Once an engine has read your page, how likely it is to quote you rather than the next result.',
    math: `${usable.map((s) => `${s.label} ${s.score} × ${s.weight}`).join(' + ')}${
      weightUsed < 1 ? ` ÷ ${round(weightUsed, 2)} (one part could not be measured)` : ''
    } = ${gross}${c.stuffing.penalty > 0 ? `, minus ${c.stuffing.penalty} for repeated-phrase stuffing` : ''} = ${score}/100.`,
    subComponents,
  };
}

/* -------------------------------------------------------------------------- */
/* caps                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Caps exist because averages lie about gates. A site with excellent writing that
 * refuses every AI retrieval crawler is not "70/100 — room to improve"; it is
 * uncitable. The cap makes the report say so.
 */
function computeCaps(c: CrawlabilityResult): ScoreCap[] {
  const caps: ScoreCap[] = [];
  const byToken = new Map(c.bots.map((b) => [b.bot, b]));

  const families: { name: string; tokens: string[] }[] = [
    { name: 'ChatGPT', tokens: ['OAI-SearchBot', 'ChatGPT-User'] },
    { name: 'Claude', tokens: ['Claude-SearchBot', 'Claude-User'] },
    { name: 'Perplexity', tokens: ['PerplexityBot', 'Perplexity-User'] },
  ];

  const lockedOut = families.filter((f) =>
    f.tokens.every((t) => {
      const v = byToken.get(t);
      return v ? botAccess(v).value < 1 : false;
    }),
  );

  if (lockedOut.length >= 3) {
    caps.push({ applied: true, capValue: 35, reason: 'Every major AI engine outside Google is blocked from fetching your pages, so it cannot cite you at all.' });
  } else if (lockedOut.length === 2) {
    caps.push({ applied: true, capValue: 50, reason: `${lockedOut.map((f) => f.name).join(' and ')} are both blocked from fetching your pages.` });
  } else if (lockedOut.length === 1) {
    caps.push({ applied: true, capValue: 65, reason: `${lockedOut[0].name} is blocked from fetching your pages, so it cannot cite you.` });
  }

  const googlebot = c.google.googlebotAllowed;
  if (!googlebot || c.google.noindex) {
    caps.push({
      applied: true,
      capValue: 30,
      reason: !googlebot
        ? 'Googlebot is blocked in robots.txt. Google AI Overviews read the normal Search index, so this removes you from Google’s AI answers too.'
        : 'The homepage is marked "noindex", which keeps it out of Google’s index and therefore out of AI Overviews.',
    });
  }
  if (c.google.httpStatus === null || c.google.httpStatus >= 400) {
    caps.push({
      applied: true,
      capValue: 25,
      reason: `The homepage returned ${c.google.httpStatus ?? 'no response'} to a plain request. Crawlers get the same thing.`,
    });
  }

  return caps;
}

/* -------------------------------------------------------------------------- */
/* assembly                                                                    */
/* -------------------------------------------------------------------------- */

export function buildScore(args: {
  visibility: VisibilityResult;
  crawlability: CrawlabilityResult;
  credibility: CredibilityResult;
}): ScoreBreakdown {
  const components = [
    scoreVisibility(args.visibility),
    scoreCrawlability(args.crawlability),
    scoreCredibility(args.credibility),
  ];

  const usable = components.filter((c) => !c.unavailable?.excludedFromScore);
  const weightUsed = usable.reduce((s, c) => s + c.weight, 0);
  const raw = round(usable.reduce((s, c) => s + c.score * c.weight, 0) / weightUsed);

  const caps = computeCaps(args.crawlability);
  const activeCap = caps.length > 0 ? Math.min(...caps.map((c) => c.capValue)) : 100;
  const overall = Math.min(raw, activeCap);

  const band = BANDS.find((b) => overall >= b.min) ?? BANDS[BANDS.length - 1];
  const presenceMeasured = !components.find((c) => c.id === 'visibility')?.unavailable?.excludedFromScore;
  // The band copy describes whether engines cite you. If presence was never
  // measured, saying "they do cite you" would be a claim the audit did not test.
  const bandDescription = presenceMeasured
    ? band.description
    : `This score covers only what is technically stopping AI engines from reading and quoting the site. Whether they actually cite it was not measured on this run, so treat this as a readiness score, not a visibility result.`;

  const formulaParts = usable.map((c) => `${c.label} ${c.score} × ${round(c.weight * 100)}%`);
  let formula = `${formulaParts.join('  +  ')}`;
  if (weightUsed < 0.999) formula += `  ÷ ${round(weightUsed * 100)}%`;
  formula += `  =  ${raw}`;
  if (overall < raw) formula += `  →  capped at ${overall}`;

  const excluded = components.filter((c) => c.unavailable?.excludedFromScore);

  return {
    overall,
    band: { label: presenceMeasured ? band.label : `${band.label} (readiness only)`, description: bandDescription },
    components,
    caps,
    formula,
    renormalisedNote:
      excluded.length > 0
        ? `${excluded.map((c) => c.label).join(' and ')} could not be measured on this run, so ${
            excluded.length === 1 ? 'its weight was' : 'their weights were'
          } removed and the remaining weights were scaled up to 100%. The missing check is shown as unmeasured rather than scored zero.`
        : undefined,
  };
}
