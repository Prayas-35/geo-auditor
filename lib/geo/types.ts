/**
 * The shape of a GEO audit.
 *
 * Design rule that drives everything in this file: **no number appears in the
 * report without the arithmetic that produced it, and no finding appears without
 * the raw observation that produced it.** So every score carries a `math` string
 * and every finding carries an `evidence[]` array. If you add a check, you must
 * be able to fill both in.
 */

export type AuditInput = {
  /** Required. Anything the user types; normalised by `normaliseUrl`. */
  url: string;
  /** Optional overrides. Provided ones are trusted over LLM inference. */
  businessName?: string;
  whatTheyDo?: string;
  city?: string;
  /** Skip the live AI-engine queries (Check 1). Used for fast local iteration. */
  skipVisibility?: boolean;
};

/* -------------------------------------------------------------------------- */
/* Evidence                                                                    */
/* -------------------------------------------------------------------------- */

export type Evidence =
  | { kind: 'text'; label: string; value: string }
  | { kind: 'code'; label: string; language?: string; value: string }
  | { kind: 'table'; label: string; columns: string[]; rows: string[][] }
  | { kind: 'quote'; label: string; value: string; source?: string }
  | { kind: 'compare'; label: string; beforeLabel: string; before: string; afterLabel: string; after: string };

/* -------------------------------------------------------------------------- */
/* Findings                                                                    */
/* -------------------------------------------------------------------------- */

export type CheckId = 'visibility' | 'crawlability' | 'credibility';

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'good';

export type CopyPasteBlock = {
  label: string;
  language?: string;
  content: string;
  /** True when the block contains [PLACEHOLDERS] the owner must fill in. */
  needsOwnerInput?: boolean;
};

export type Finding = {
  id: string;
  check: CheckId;
  severity: Severity;
  /** Plain language. No jargon in the title, ever. */
  title: string;
  /** What we actually observed on *this* site. Must name pages/values. */
  whatWeFound: string;
  /** Why a business owner should care. Jargon explained inline on first use. */
  whyItMatters: string;
  evidence: Evidence[];
  fix?: {
    summary: string;
    steps?: string[];
    copyPaste?: CopyPasteBlock[];
    whoDoesIt: 'You, today' | 'Your web developer' | 'Your hosting provider' | 'You + your web developer';
    timeEstimate: string;
  };
  /** 1 = barely moves the needle, 5 = unblocks AI visibility entirely. */
  impact: 1 | 2 | 3 | 4 | 5;
  /** 1 = minutes, 5 = a project. */
  effort: 1 | 2 | 3 | 4 | 5;
  /** Why this check exists at all — the citation. Shown in the report. */
  basis: string;
};

/* -------------------------------------------------------------------------- */
/* Scoring                                                                     */
/* -------------------------------------------------------------------------- */

export type ScoreComponent = {
  id: string;
  label: string;
  /** 0-100. */
  score: number;
  /** Weight within its parent, 0-1. */
  weight: number;
  /** One line on what this measures, for a non-expert. */
  detail: string;
  /** The literal arithmetic. e.g. "2 of 7 queries cited us → 29/100". */
  math: string;
  subComponents?: ScoreComponent[];
  /** Set when the component could not be measured (missing key, fetch failure). */
  unavailable?: { reason: string; excludedFromScore: boolean };
};

export type ScoreCap = {
  applied: boolean;
  capValue: number;
  reason: string;
};

export type ScoreBreakdown = {
  overall: number;
  band: { label: string; description: string };
  components: ScoreComponent[];
  caps: ScoreCap[];
  /** Human-readable formula, printed in the report above the breakdown. */
  formula: string;
  /** Set if one or more checks were unavailable and weights were renormalised. */
  renormalisedNote?: string;
};

/* -------------------------------------------------------------------------- */
/* Business identity                                                           */
/* -------------------------------------------------------------------------- */

export type BusinessIdentity = {
  name: string;
  /** e.g. "independent bookshop", "B2B payroll software" */
  category: string;
  /** City / service area. Empty string if the business isn't location-bound. */
  location: string;
  /** True when the business sells to a local catchment (changes the query set). */
  isLocal: boolean;
  /** Short description used in prompts. */
  summary: string;
  /** Competitor names the site itself mentions, if any. */
  namedCompetitors: string[];
  /** How each field was determined — shown as evidence in the report. */
  provenance: Record<string, string>;
};

/* -------------------------------------------------------------------------- */
/* Check 1 — AI Answer Presence                                                */
/* -------------------------------------------------------------------------- */

export type QueryTier = 'brand' | 'discovery' | 'comparison';

export type CitedSource = {
  url: string;
  domain: string;
  title?: string;
  /** 1-indexed position in the engine's source list. */
  position: number;
  isTarget: boolean;
};

export type VisibilityOutcome =
  | 'cited_top3'
  | 'cited'
  | 'mentioned_not_cited'
  | 'absent'
  /**
   * The engine answered without searching at all. Not scored: we observed no
   * retrieval decision, so calling it "absent" would be inventing a result. It
   * gets its own finding instead, because an answer built from model memory is one
   * the business has no way to influence or correct.
   */
  | 'no_retrieval';

export type VisibilityQueryResult = {
  query: string;
  tier: QueryTier;
  /** Why this query is in the set — shown in the report. */
  rationale: string;
  /** Human-readable engine label. */
  engine: string;
  engineId: string;
  model: string;
  status: 'ok' | 'error';
  error?: string;
  answer: string;
  /** The searches the engine actually ran. Empty when it did not search. */
  engineSearches: string[];
  /** False when the engine answered from model memory with no web retrieval. */
  retrieved: boolean;
  sources: CitedSource[];
  outcome: VisibilityOutcome;
  /** 0-1. See scoring.ts for the mapping. */
  points: number;
  /** Domains cited that were not the target. */
  competitorDomains: string[];
};

export type EngineStatus = {
  id: string;
  label: string;
  model: string;
  /** What a result from this engine is evidence of. Printed in the report. */
  evidenceMeaning: string;
  used: boolean;
  /** Exact reason an engine was not used. Never blank when `used` is false. */
  unavailableReason?: string;
  queriesRun: number;
};

export type ManualSpotCheck = {
  engine: string;
  query: string;
  recordedAt: string;
  appeared: boolean;
  notes: string;
  citedInstead?: string[];
};

export type VisibilityResult = {
  available: boolean;
  unavailableReason?: string;
  engine: string;
  /** Every engine considered, whether it ran, and why not if it didn't. */
  engines: EngineStatus[];
  queries: VisibilityQueryResult[];
  /** domain -> times cited across the whole query set, target excluded. */
  competitorLeaderboard: { domain: string; citations: number; queries: string[] }[];
  targetCitations: number;
  /** Hand-recorded checks against engines with no free API. Clearly labelled. */
  manualSpotChecks: ManualSpotCheck[];
};

/* -------------------------------------------------------------------------- */
/* Check 2 — AI Crawlability                                                   */
/* -------------------------------------------------------------------------- */

export type BotPurpose = 'retrieval' | 'training';

export type BotVerdict = {
  bot: string;
  operator: string;
  purpose: BotPurpose;
  /** Plain-language consequence of blocking this bot. */
  affects: string;
  robots: 'allowed' | 'blocked' | 'no-robots-file';
  /** The literal robots.txt line that decided it. */
  robotsRule?: string;
  /** Live request sent with this bot's real user-agent string. */
  probe?: {
    status: number | null;
    /** True when the browser UA gets 200 but this bot UA does not. */
    blockedAtEdge: boolean;
    note: string;
    server?: string;
  };
};

export type RenderGap = {
  available: boolean;
  unavailableReason?: string;
  rawWords: number;
  renderedWords: number;
  /** rawWords / renderedWords, 0-1. */
  parity: number;
  /** Facts present in rendered HTML but missing from raw HTML. */
  missingFromRaw: { fact: string; value: string }[];
  rawSample: string;
  renderedSample: string;
};

/**
 * Cloudflare's `Content-Signal` robots.txt extension, which states what a site
 * permits in machine-readable form and doubles as an express reservation of rights
 * under Article 4 of the EU copyright directive. Distinct from a Disallow rule:
 * this is a declaration of permission, not a block.
 *
 * The values that matter here:
 *   search   — may index for classic search results
 *   ai-input — may use the content in a generative answer (RAG / grounding).
 *              `ai-input=no` is a site asking not to appear in AI answers at all.
 *   ai-train — may train models on it
 */
export type ContentSignals = {
  present: boolean;
  /** The literal directive line. */
  raw?: string;
  /** Which user-agent group it was declared under. */
  group?: string;
  search?: 'yes' | 'no';
  aiInput?: 'yes' | 'no';
  aiTrain?: 'yes' | 'no';
  use?: string;
  /** True when the robots.txt was written by a CDN rather than the owner. */
  cdnManaged: boolean;
};

export type CrawlabilityResult = {
  robotsTxt: { url: string; status: number | null; body: string | null };
  contentSignals: ContentSignals;
  /**
   * Which CDN/WAF is in front of the site, detected from response headers. Drives
   * the vendor-specific instructions in the edge-blocking fix — "turn off Block AI
   * bots in Cloudflare" is actionable, "ask your host" is not.
   */
  edgeVendor: string | null;
  bots: BotVerdict[];
  google: {
    googlebotAllowed: boolean;
    httpStatus: number | null;
    hasTitle: boolean;
    title: string;
    hasMetaDescription: boolean;
    metaDescription: string;
    noindex: boolean;
    noindexSource?: string;
    canonical?: string;
  };
  renderGap: RenderGap;
  /** Informational only — Google states it ignores llms.txt. Not scored. */
  llmsTxt: { present: boolean; url: string; status: number | null };
};

/* -------------------------------------------------------------------------- */
/* Check 3 — Citation-Worthiness                                               */
/* -------------------------------------------------------------------------- */

export type ContentSignal = {
  id: string;
  label: string;
  /** 0-100 */
  score: number;
  math: string;
  /** Literal snippets from the site that justify the score. */
  examples: { pageUrl: string; snippet: string; note: string }[];
};

export type ParagraphRewrite = {
  pageUrl: string;
  original: string;
  issues: string[];
  /** Model-written replacement. Placeholders where a real number is needed. */
  rewrite: string;
  /** What technique was applied and why, citing the paper's effect size. */
  technique: string;
  needsOwnerInput: boolean;
};

export type CredibilityResult = {
  pagesAnalysed: { url: string; words: number; title: string }[];
  signals: ContentSignal[];
  stuffing: {
    detected: boolean;
    penalty: number;
    phrases: { phrase: string; count: number; per1000Words: number }[];
  };
  /** LLM judgement: could a competitor's site say the exact same thing? */
  commodityVerdict: {
    available: boolean;
    unavailableReason?: string;
    /** 0-100, higher = more first-hand/specific. */
    specificityScore: number;
    reasoning: string;
    genericClaims: string[];
    firstHandClaims: string[];
  };
  rewrites: ParagraphRewrite[];
};

/* -------------------------------------------------------------------------- */
/* The report                                                                  */
/* -------------------------------------------------------------------------- */

export type AuditReport = {
  schemaVersion: 2;
  slug: string;
  generatedAt: string;
  durationMs: number;
  input: AuditInput;
  target: { url: string; domain: string; finalUrl: string };
  identity: BusinessIdentity;
  score: ScoreBreakdown;
  headline: {
    /** The one-sentence gut punch, generated from real findings. */
    verdict: string;
    /** 3-5 bullets a business owner reads in 60 seconds. */
    bullets: string[];
  };
  visibility: VisibilityResult;
  crawlability: CrawlabilityResult;
  credibility: CredibilityResult;
  findings: Finding[];
  /** findings sorted by impact/effort, with the ratio shown. */
  priorities: { finding: Finding; ratio: number; rank: number }[];
  /** Things this tool structurally cannot see. Honesty section. */
  limitations: string[];
  /** Non-fatal problems hit during the run. Surfaced, not swallowed. */
  runWarnings: string[];
  providers: { name: string; usedFor: string; model: string; live: boolean }[];
};

/* -------------------------------------------------------------------------- */
/* Streaming progress                                                          */
/* -------------------------------------------------------------------------- */

export type ProgressEvent =
  | { type: 'phase'; id: string; label: string; status: 'start' | 'done' | 'warn'; detail?: string }
  | { type: 'log'; message: string }
  | { type: 'done'; slug: string; report: AuditReport }
  | { type: 'error'; message: string };
