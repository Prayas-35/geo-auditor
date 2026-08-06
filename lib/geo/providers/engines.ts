/**
 * The AI engines Check 1 can query, and what each one is actually evidence of.
 *
 * ## Why there is a registry rather than one hard-coded provider
 *
 * The plan for this tool assumed Gemini's free tier could do Google Search
 * grounding, because that returns the list of pages the engine retrieved — the
 * evidence Check 1 is built on. On a current free API key it cannot: ungrounded
 * `generateContent` returns 200, and the identical request with the
 * `google_search` tool attached returns 429 RESOURCE_EXHAUSTED every time.
 * Grounding is a paid-tier feature now.
 *
 * So engines are pluggable and probed lazily. Gemini is tried first because it is
 * the closest thing to Google's own AI answer surface; if the account cannot
 * ground, it is marked unavailable **with the exact reason printed in the report**
 * and the audit falls through to an engine that can retrieve. If billing is ever
 * enabled on the key, Gemini starts being used again with no code change.
 *
 * ## What each engine is evidence of
 *
 * - `gemini-grounded`: Gemini answering with live Google Search grounding. The
 *   closest available proxy for Google AI Overviews / AI Mode, which are built on
 *   the same Search index.
 * - `groq-compound`: a hosted agentic model that performs live web search and
 *   returns the results it retrieved. Evidence of the general "assistant searches
 *   the web, then answers" behaviour common to ChatGPT search and Perplexity —
 *   not of Google specifically.
 *
 * Neither is ChatGPT or Perplexity themselves. Neither has a free API that
 * returns retrieved sources, which is why the report keeps a separate,
 * clearly-labelled table for hand-recorded checks in those apps.
 */

import { domainOf, mapLimit, safeFetch } from '../util';

export type EngineId =
  | 'perplexity-sonar'
  | 'openai-online'
  | 'exa-answer'
  | 'gemini-grounded'
  | 'groq-compound';

/**
 * `primary` engines are queried for every question. `fallback` engines are only
 * used when no primary is available, so a free-but-flaky engine never adds
 * minutes of rate-limit waiting to a run that already has good evidence.
 */
export type EngineTier = 'primary' | 'fallback';

export type EngineSource = { url: string; title?: string; domain: string; position: number };

export type EngineAnswer = {
  engineId: EngineId;
  engineLabel: string;
  model: string;
  text: string;
  /** The searches the engine chose to run. Empty when it did not search. */
  searches: string[];
  sources: EngineSource[];
  /**
   * Did the engine actually retrieve anything, or answer from model memory?
   * This distinction matters: an answer with no retrieval tells you nothing about
   * whether the site is citable, and scoring it as "absent" would be wrong.
   */
  retrieved: boolean;
};

/** Thrown when an engine cannot be used at all — stop trying it this run. */
export class EnginePermanentlyUnavailable extends Error {}
/** Thrown for rate limits and timeouts — worth one patient retry. */
export class EngineTransientError extends Error {
  constructor(message: string, readonly retryAfterMs: number) {
    super(message);
  }
}

export type Engine = {
  id: EngineId;
  label: string;
  tier: EngineTier;
  /** One sentence for the report on what this engine's result means. */
  evidenceMeaning: string;
  /**
   * Minimum gap between calls to this engine. Not politeness — a hard
   * requirement on rate-limited free tiers where a single search-grounded answer
   * consumes the whole per-minute token budget, so firing the next query early
   * guarantees a failure rather than a result.
   */
  minIntervalMs: number;
  configured(): boolean;
  model(): string;
  ask(query: string): Promise<EngineAnswer>;
};

/* ========================================================================== */
/* OpenRouter — the engines that actually answer the brief's question          */
/* ========================================================================== */

/**
 * OpenRouter gives access to models that perform live web search and return the
 * pages they cited, which is exactly the evidence Check 1 needs — and unlike the
 * free-tier options it works reliably.
 *
 * Two engines are registered:
 *
 *   `perplexity/sonar` is Perplexity itself. For a GEO audit that is the single
 *   most faithful engine available: it is one of the products businesses are
 *   actually invisible inside, not a proxy for one.
 *
 *   `openai/gpt-4o-mini:online` is an OpenAI model with OpenRouter's web plugin.
 *   It stands in for "ChatGPT with search on" — the same shape of behaviour, but
 *   not the ChatGPT product, and the report says so.
 *
 * These are paid, at roughly $0.005 per question. A six-question audit costs a
 * few pence per engine. `max_tokens` is capped deliberately: an uncapped request
 * reserves the model's full context against the account balance and gets refused
 * with HTTP 402 even when the actual answer would cost a fraction of a penny.
 */
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

type OpenRouterResponse = {
  choices?: {
    message?: {
      content?: string;
      annotations?: {
        type?: string;
        url_citation?: { url?: string; title?: string; content?: string };
      }[];
    };
  }[];
  /** Some providers return a flat citation list alongside the annotations. */
  citations?: string[];
  usage?: { total_tokens?: number; cost?: number };
  error?: { message?: string; code?: number };
};

function openRouterEngine(spec: {
  id: EngineId;
  label: string;
  model: string;
  evidenceMeaning: string;
}): Engine {
  return {
    id: spec.id,
    label: spec.label,
    tier: 'primary',
    evidenceMeaning: spec.evidenceMeaning,
    minIntervalMs: 1_500,
    configured: () => Boolean(process.env.OPENROUTER_API_KEY),
    model: () => spec.model,

    async ask(query) {
      const res = await postJson(
        OPENROUTER_URL,
        {
          model: spec.model,
          messages: [{ role: 'user', content: query }],
          // Capped for cost, and because a customer reads the first paragraph of
          // an AI answer, not the tenth.
          max_tokens: 700,
          temperature: 0,
        },
        {
          authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
          'HTTP-Referer': 'http://localhost:3000',
          'X-Title': 'GEO Auditor',
        },
      );

      if (res.status === 402) {
        throw new EnginePermanentlyUnavailable(
          'OpenRouter refused the request for lack of credit (HTTP 402). Top up at openrouter.ai/settings/credits, or remove OPENROUTER_API_KEY to fall back to the free engines.',
        );
      }
      if (res.status === 401 || res.status === 403) {
        throw new EnginePermanentlyUnavailable(`OpenRouter rejected the API key (HTTP ${res.status}).`);
      }
      if (res.status === 429) {
        throw new EngineTransientError('OpenRouter rate limit (HTTP 429).', 20_000);
      }
      if (res.status !== 200) {
        throw new EngineTransientError(`OpenRouter HTTP ${res.status}: ${res.body.slice(0, 200)}`, 10_000);
      }

      let json: OpenRouterResponse;
      try {
        json = JSON.parse(res.body) as OpenRouterResponse;
      } catch {
        throw new EngineTransientError('OpenRouter returned a response that was not JSON.', 10_000);
      }
      if (json.error) {
        const message = json.error.message ?? 'unknown error';
        if (/credit|402/i.test(message)) throw new EnginePermanentlyUnavailable(`OpenRouter: ${message}`);
        throw new EngineTransientError(`OpenRouter: ${message}`, 10_000);
      }

      const message = json.choices?.[0]?.message;
      const text = (message?.content ?? '').trim();

      const raw: { url: string; title?: string }[] = [];
      for (const ann of message?.annotations ?? []) {
        const c = ann.url_citation;
        if (c?.url) raw.push({ url: c.url, title: c.title });
      }
      for (const url of json.citations ?? []) {
        if (typeof url === 'string') raw.push({ url });
      }

      const deduped = [...new Map(raw.map((r) => [r.url, r])).values()];
      const sources: EngineSource[] = deduped.map((r, i) => ({
        url: r.url,
        title: r.title,
        domain: domainOf(r.url) || 'unknown',
        position: i + 1,
      }));

      return {
        engineId: spec.id,
        engineLabel: spec.label,
        model: spec.model,
        text,
        // These engines don't report the search terms they used, only the pages
        // they retrieved. Claiming otherwise would be inventing evidence.
        searches: [],
        sources,
        retrieved: sources.length > 0,
      };
    },
  };
}

export const perplexityEngine = openRouterEngine({
  id: 'perplexity-sonar',
  label: 'Perplexity (Sonar, live web search)',
  model: 'perplexity/sonar',
  evidenceMeaning:
    'Perplexity itself, via OpenRouter — one of the AI search products your customers actually use, answering with live web search and returning the pages it cited.',
});

export const openAiOnlineEngine = openRouterEngine({
  id: 'openai-online',
  label: 'OpenAI GPT-4o mini with live web search',
  model: 'openai/gpt-4o-mini:online',
  evidenceMeaning:
    'An OpenAI model answering with live web search attached. A close stand-in for "ChatGPT with search turned on" — the same retrieve-then-answer behaviour, though not the ChatGPT product itself.',
});

/* ========================================================================== */
/* Exa — /answer, a grounded answer engine                                     */
/* ========================================================================== */

/**
 * Exa's `/answer` endpoint: it searches, then writes an answer and returns the
 * pages it cited. That retrieve-then-answer shape is the thing Check 1 measures,
 * which is why this uses `/answer` rather than `/search`.
 *
 * `/search` would return the retrieval layer — a ranked list of pages. Useful,
 * but it is not an AI answer, and scoring a business against a plain result list
 * would quietly turn this back into a ranking tool.
 *
 * Honest framing, which the report repeats: Exa is a search-and-answer API, not a
 * consumer assistant. A result here is evidence of what a retrieval-augmented
 * answer engine surfaces for the question. It is weaker evidence than Perplexity,
 * which is a product customers actually use.
 */
const EXA_ANSWER_URL = 'https://api.exa.ai/answer';

type ExaAnswerResponse = {
  answer?: string;
  citations?: { url?: string; title?: string; id?: string }[];
  costDollars?: { total?: number };
  error?: string;
  message?: string;
};

export const exaAnswerEngine: Engine = {
  id: 'exa-answer',
  label: 'Exa answer engine (live neural web search)',
  tier: 'primary',
  evidenceMeaning:
    'A retrieval-augmented answer engine: it searches the live web, writes an answer, and returns the pages it cited. Evidence of what an AI answer built from current web sources looks like for this question — though Exa is a search API rather than a consumer assistant like ChatGPT or Perplexity.',
  minIntervalMs: 1_500,
  configured: () => Boolean(process.env.EXA_API_KEY),
  model: () => 'exa/answer',

  async ask(query) {
    const res = await postJson(
      EXA_ANSWER_URL,
      { query, stream: false, text: false },
      { 'x-api-key': process.env.EXA_API_KEY ?? '' },
    );

    if (res.status === 401 || res.status === 403) {
      throw new EnginePermanentlyUnavailable(`Exa rejected the API key (HTTP ${res.status}).`);
    }
    if (res.status === 402) {
      throw new EnginePermanentlyUnavailable(
        'Exa refused the request for lack of credit (HTTP 402). Top up at dashboard.exa.ai.',
      );
    }
    if (res.status === 429) {
      throw new EngineTransientError('Exa rate limit (HTTP 429).', 20_000);
    }
    if (res.status !== 200) {
      throw new EngineTransientError(`Exa HTTP ${res.status}: ${res.body.slice(0, 200)}`, 10_000);
    }

    let json: ExaAnswerResponse;
    try {
      json = JSON.parse(res.body) as ExaAnswerResponse;
    } catch {
      throw new EngineTransientError('Exa returned a response that was not JSON.', 10_000);
    }
    if (json.error) throw new EngineTransientError(`Exa: ${json.error}`, 10_000);

    const raw = (json.citations ?? []).filter((c) => c.url);
    const deduped = [...new Map(raw.map((c) => [c.url as string, c])).values()];
    const sources: EngineSource[] = deduped.map((c, i) => ({
      url: c.url as string,
      title: c.title,
      domain: domainOf(c.url as string) || 'unknown',
      position: i + 1,
    }));

    return {
      engineId: 'exa-answer',
      engineLabel: exaAnswerEngine.label,
      model: 'exa/answer',
      text: (json.answer ?? '').trim(),
      // Exa expands the question into its own queries internally and does not
      // report them. Claiming a search term we never saw would be inventing it.
      searches: [],
      sources,
      retrieved: sources.length > 0,
    };
  },
};

/* ========================================================================== */
/* Gemini + Google Search grounding                                            */
/* ========================================================================== */

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';

const GEMINI_MODEL_PREFERENCE = [
  'gemini-flash-latest',
  'gemini-3-flash-preview',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-2.5-flash',
  'gemini-2.0-flash',
];

let geminiModel: string | null = null;

function geminiKey(): string | undefined {
  return process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
}

async function resolveGeminiModel(): Promise<string> {
  if (geminiModel) return geminiModel;
  const configured = process.env.GEMINI_MODEL;
  if (configured) {
    geminiModel = configured;
    return configured;
  }
  // The model list is advisory, not a guarantee: `gemini-2.5-flash` is listed on a
  // new key and then 404s with "no longer available to new users". So preference
  // order is what decides, and the call itself is where availability is proven.
  const res = await safeFetch(`${GEMINI_BASE}/models?key=${geminiKey()}&pageSize=200`, { timeoutMs: 15_000 });
  if (res.status === 200) {
    try {
      const json = JSON.parse(res.body) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
      const ids = (json.models ?? [])
        .filter((m) => (m.supportedGenerationMethods ?? ['generateContent']).includes('generateContent'))
        .map((m) => m.name.replace(/^models\//, ''));
      const hit = GEMINI_MODEL_PREFERENCE.find((p) => ids.includes(p));
      if (hit) {
        geminiModel = hit;
        return hit;
      }
    } catch {
      /* fall through */
    }
  }
  geminiModel = GEMINI_MODEL_PREFERENCE[0];
  return geminiModel;
}

type GeminiResponse = {
  candidates?: {
    content?: { parts?: { text?: string }[] };
    groundingMetadata?: {
      webSearchQueries?: string[];
      groundingChunks?: { web?: { uri?: string; title?: string; domain?: string } }[];
    };
    annotations?: { type?: string; url?: string; title?: string }[];
  }[];
  promptFeedback?: { blockReason?: string };
  error?: { message?: string; status?: string };
};

export const geminiEngine: Engine = {
  id: 'gemini-grounded',
  label: 'Gemini with live Google Search grounding',
  tier: 'primary',
  evidenceMeaning:
    'The closest available proxy for Google AI Overviews and AI Mode, which are built on the same Google Search index this engine grounds against.',
  minIntervalMs: 4_000,
  configured: () => Boolean(geminiKey()),
  model: () => geminiModel ?? process.env.GEMINI_MODEL ?? GEMINI_MODEL_PREFERENCE[0],

  async ask(query) {
    const model = await resolveGeminiModel();
    const body = {
      contents: [{ role: 'user', parts: [{ text: query }] }],
      tools: [{ google_search: {} }],
      generationConfig: { temperature: 0 },
    };

    let res = await postJson(`${GEMINI_BASE}/models/${model}:generateContent?key=${geminiKey()}`, body);

    // Older model families want the legacy tool name. Retry rather than report a
    // false "not visible" caused by our own request shape.
    if (res.status === 400 && /google_search|Unknown name|not supported/i.test(res.body)) {
      res = await postJson(`${GEMINI_BASE}/models/${model}:generateContent?key=${geminiKey()}`, {
        ...body,
        tools: [{ google_search_retrieval: {} }],
      });
    }

    if (res.status === 429) {
      // Verified behaviour on a free key: ungrounded calls succeed, grounded calls
      // 429 without a retry hint. That is a plan limitation, not a transient blip,
      // so it is permanent for this run and the report says exactly this.
      throw new EnginePermanentlyUnavailable(
        'Google Search grounding returned HTTP 429 (RESOURCE_EXHAUSTED). Ungrounded requests on the same key succeed, so the key itself is valid — grounding is not included in this account\'s plan. Enable billing on the Google Cloud project to use this engine.',
      );
    }
    if (res.status === 404) {
      throw new EnginePermanentlyUnavailable(
        `Gemini model "${model}" is not available to this key (HTTP 404). Set GEMINI_MODEL in .env.local to one your account can call.`,
      );
    }
    if (res.status === 403 || res.status === 400) {
      throw new EnginePermanentlyUnavailable(`Gemini rejected the request (HTTP ${res.status}): ${res.body.slice(0, 200)}`);
    }
    if (res.status !== 200) {
      throw new EngineTransientError(`Gemini HTTP ${res.status}: ${res.body.slice(0, 200)}`, 20_000);
    }

    let json: GeminiResponse;
    try {
      json = JSON.parse(res.body) as GeminiResponse;
    } catch {
      throw new EngineTransientError('Gemini returned a response that was not JSON.', 10_000);
    }

    const candidate = json.candidates?.[0];
    if (!candidate) {
      const reason = json.promptFeedback?.blockReason;
      throw new EngineTransientError(reason ? `Gemini blocked the query (${reason}).` : 'Gemini returned no answer.', 5_000);
    }

    const text = (candidate.content?.parts ?? []).map((p) => p.text ?? '').join('').trim();
    const meta = candidate.groundingMetadata;
    const raw: { url: string; title?: string }[] = [];
    for (const chunk of meta?.groundingChunks ?? []) {
      if (chunk.web?.uri) raw.push({ url: chunk.web.uri, title: chunk.web.domain || chunk.web.title });
    }
    for (const ann of candidate.annotations ?? []) {
      if (ann.url) raw.push({ url: ann.url, title: ann.title });
    }

    const searches = meta?.webSearchQueries ?? [];
    const sources = await resolveRedirects([...new Map(raw.map((r) => [r.url, r])).values()]);

    return {
      engineId: 'gemini-grounded',
      engineLabel: geminiEngine.label,
      model,
      text,
      searches,
      sources,
      retrieved: sources.length > 0 || searches.length > 0,
    };
  },
};

/* ========================================================================== */
/* Groq compound — live web search + synthesis                                 */
/* ========================================================================== */

const GROQ_BASE = 'https://api.groq.com/openai/v1';

/**
 * `groq/compound` routes to a large underlying model with an 8,000 tokens/minute
 * free-tier budget, and one grounded answer costs 6-8k of it — so roughly one
 * query per minute. `groq/compound-mini` has a 70k budget but returns 413 on any
 * search-backed request: its context cannot hold the results. Measured, not
 * assumed. Hence: `compound`, sequential, with real backoff.
 */
const COMPOUND_MODEL = 'groq/compound';

type CompoundSearchResult = { url?: string; title?: string; score?: number; content?: string };

type CompoundResponse = {
  choices?: {
    message?: {
      content?: string;
      executed_tools?: {
        type?: string;
        arguments?: unknown;
        output?: string;
        search_results?: { results?: CompoundSearchResult[] } | CompoundSearchResult[];
      }[];
    };
  }[];
  error?: { message?: string; code?: string };
};

export const groqCompoundEngine: Engine = {
  id: 'groq-compound',
  label: 'Groq compound with live web search',
  // Fallback only. It is free, but on the free tier it returns HTTP 413 for most
  // search-backed questions — the retrieved results exceed what a single request
  // is allowed to carry, and waiting does not help because it is a size ceiling
  // rather than a spend budget. Kept because it costs nothing to try when there
  // is no funded engine, and skipped entirely when there is.
  tier: 'fallback',
  evidenceMeaning:
    'Evidence of the general "assistant searches the web, then writes an answer from what it found" behaviour that ChatGPT search and Perplexity also use. It is not those products, and it does not use Google\'s index.',
  // A single search-grounded answer costs 6-8k of the 8k/minute free-tier budget,
  // and the per-request ceiling is the same number — so a query fired before the
  // window resets returns 413 (search results don't fit) rather than an answer.
  // Measured: six back-to-back queries produced six 413s and zero results.
  minIntervalMs: 65_000,
  configured: () => Boolean(process.env.GROQ_API_KEY),
  model: () => COMPOUND_MODEL,

  async ask(query) {
    const res = await postJson(
      `${GROQ_BASE}/chat/completions`,
      {
        model: COMPOUND_MODEL,
        messages: [{ role: 'user', content: query }],
        temperature: 0,
      },
      { authorization: `Bearer ${process.env.GROQ_API_KEY}` },
    );

    if (res.status === 429) {
      const retryAfter = Number(res.headers['retry-after']);
      const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 30_000;
      throw new EngineTransientError(
        `Groq rate limit (HTTP 429). Free tier allows 8,000 tokens/minute on this model and one grounded answer costs most of it.`,
        Math.min(waitMs + 2_000, 70_000),
      );
    }
    if (res.status === 401 || res.status === 403) {
      throw new EnginePermanentlyUnavailable(`Groq rejected the API key (HTTP ${res.status}).`);
    }
    if (res.status === 413) {
      // Not really a size error from our side: the retrieved results plus the
      // prompt exceed what the free-tier per-minute budget will admit. Waiting for
      // the window to reset is the fix, so treat it as a rate limit.
      throw new EngineTransientError(
        'Groq returned 413 — the retrieved search results did not fit within the free-tier per-request token budget. Waiting for the rate-limit window to reset.',
        65_000,
      );
    }
    if (res.status !== 200) {
      throw new EngineTransientError(`Groq HTTP ${res.status}: ${res.body.slice(0, 200)}`, 15_000);
    }

    let json: CompoundResponse;
    try {
      json = JSON.parse(res.body) as CompoundResponse;
    } catch {
      throw new EngineTransientError('Groq returned a response that was not JSON.', 10_000);
    }

    const message = json.choices?.[0]?.message;
    const text = (message?.content ?? '').trim();
    const tools = message?.executed_tools ?? [];

    const searches: string[] = [];
    const raw: { url: string; title?: string }[] = [];

    for (const tool of tools) {
      const args = tool.arguments;
      if (typeof args === 'string') {
        // Sometimes a JSON string, sometimes the bare query.
        try {
          const parsed = JSON.parse(args) as { query?: string };
          if (parsed.query) searches.push(parsed.query);
          else searches.push(args);
        } catch {
          searches.push(args);
        }
      } else if (args && typeof args === 'object' && 'query' in args) {
        const q = (args as { query?: string }).query;
        if (q) searches.push(q);
      }

      const sr = tool.search_results;
      const results = Array.isArray(sr) ? sr : (sr?.results ?? []);
      for (const r of results) {
        if (r?.url) raw.push({ url: r.url, title: r.title });
      }
      // Fallback: the tool's plain-text output lists results as "URL: ..." lines.
      if (results.length === 0 && tool.output) {
        for (const m of tool.output.matchAll(/^URL:\s*(\S+)/gm)) raw.push({ url: m[1] });
      }
    }

    const deduped = [...new Map(raw.map((r) => [r.url, r])).values()];
    const sources: EngineSource[] = deduped.map((r, i) => ({
      url: r.url,
      title: r.title,
      domain: domainOf(r.url) || 'unknown',
      position: i + 1,
    }));

    return {
      engineId: 'groq-compound',
      engineLabel: groqCompoundEngine.label,
      model: COMPOUND_MODEL,
      text,
      searches: [...new Set(searches)],
      sources,
      // Zero executed tools means the model answered from memory without looking
      // anything up. Observed on brand questions — a real and reportable outcome.
      retrieved: tools.length > 0,
    };
  },
};

/**
 * Preference order. Perplexity first because it is a real AI search product
 * rather than a proxy for one; Gemini next because it grounds against Google's
 * own index, which is what drives AI Overviews; the free Groq engine last, and
 * only when nothing else is funded.
 */
export const ENGINES: Engine[] = [
  perplexityEngine,
  openAiOnlineEngine,
  exaAnswerEngine,
  geminiEngine,
  groqCompoundEngine,
];

/* ========================================================================== */
/* shared helpers                                                              */
/* ========================================================================== */

async function postJson(url: string, body: unknown, headers: Record<string, string> = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      cache: 'no-store',
    });
    const responseHeaders: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      responseHeaders[k.toLowerCase()] = v;
    });
    return { status: res.status, body: await res.text(), headers: responseHeaders };
  } catch (err) {
    if (controller.signal.aborted) throw new EngineTransientError('The engine took longer than 120s to answer.', 10_000);
    throw new EngineTransientError(err instanceof Error ? err.message : String(err), 10_000);
  } finally {
    clearTimeout(timer);
  }
}

const redirectCache = new Map<string, { url: string; domain: string }>();

/**
 * Gemini returns grounding links as `vertexaisearch.cloud.google.com/...redirect`
 * URLs. Following them yields the real page, which the report needs so an owner
 * can click through to whoever was cited instead of them.
 */
async function resolveRedirects(raw: { url: string; title?: string }[]): Promise<EngineSource[]> {
  return mapLimit(raw, 5, async (item, index) => {
    const cached = redirectCache.get(item.url);
    if (cached) return { url: cached.url, domain: cached.domain, title: item.title, position: index + 1 };

    const direct = domainOf(item.url);
    const isRedirect = /vertexaisearch\.cloud\.google\.com|grounding-api-redirect/.test(item.url);
    if (!isRedirect && direct) {
      redirectCache.set(item.url, { url: item.url, domain: direct });
      return { url: item.url, domain: direct, title: item.title, position: index + 1 };
    }

    const res = await safeFetch(item.url, { timeoutMs: 10_000, maxBytes: 2000 });
    const finalUrl = res.finalUrl && !/grounding-api-redirect/.test(res.finalUrl) ? res.finalUrl : item.url;
    const domain = domainOf(finalUrl) || domainFromTitle(item.title) || 'unknown';
    redirectCache.set(item.url, { url: finalUrl, domain });
    return { url: finalUrl, domain, title: item.title, position: index + 1 };
  });
}

function domainFromTitle(title?: string): string {
  if (!title) return '';
  const m = title.trim().match(/^([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i);
  return m ? m[1].toLowerCase().replace(/^www\./, '') : '';
}
