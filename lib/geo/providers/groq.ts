/**
 * Groq — used for the judgement and rewriting steps only (Check 3, plus business
 * identity extraction). Never used for Check 1: Groq's hosted models have no
 * live web search, so asking one "who are the best plumbers in Leeds" would test
 * its training memory, not what an AI search product actually shows a user today.
 *
 * Model IDs on hosted-open-weight platforms get retired regularly. Rather than
 * hard-coding one and breaking six weeks from now, this resolves a model once per
 * process: try the configured/default candidates, and if none are live, ask the
 * platform what it has and pick the best match.
 */

const GROQ_BASE = 'https://api.groq.com/openai/v1';

const CANDIDATE_MODELS = [
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
];

/** Preference order when falling back to whatever the account can see. */
const FALLBACK_PREFERENCE = [/llama.*70b/i, /llama.*versatile/i, /gpt-oss/i, /kimi/i, /qwen/i, /llama/i];

let resolvedModel: string | null = null;

export class GroqUnavailable extends Error {}

export function groqConfigured(): boolean {
  return Boolean(process.env.GROQ_API_KEY);
}

async function listModels(key: string): Promise<string[]> {
  const res = await fetch(`${GROQ_BASE}/models`, { headers: { authorization: `Bearer ${key}` } });
  if (!res.ok) return [];
  const json = (await res.json()) as { data?: { id: string }[] };
  return (json.data ?? []).map((m) => m.id);
}

async function resolveModel(key: string): Promise<string> {
  if (resolvedModel) return resolvedModel;
  const configured = process.env.GROQ_MODEL;
  const candidates = configured ? [configured, ...CANDIDATE_MODELS] : CANDIDATE_MODELS;

  const available = await listModels(key);
  if (available.length === 0) {
    // Couldn't list (older key scope) — just try the first candidate and let the
    // completion call surface any error.
    resolvedModel = candidates[0];
    return resolvedModel;
  }
  const hit = candidates.find((c) => available.includes(c));
  if (hit) {
    resolvedModel = hit;
    return hit;
  }
  for (const pref of FALLBACK_PREFERENCE) {
    const match = available.find((m) => pref.test(m) && !/whisper|tts|guard|vision/i.test(m));
    if (match) {
      resolvedModel = match;
      return match;
    }
  }
  throw new GroqUnavailable(
    `No usable chat model on this Groq account. Available: ${available.slice(0, 10).join(', ')}`,
  );
}

export function groqModelInUse(): string {
  return resolvedModel ?? process.env.GROQ_MODEL ?? CANDIDATE_MODELS[0];
}

type ChatOptions = {
  system: string;
  user: string;
  /** Ask for a JSON object back and parse it. */
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
};

export async function groqChat(opts: ChatOptions): Promise<string> {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new GroqUnavailable('GROQ_API_KEY is not set.');
  const model = await resolveModel(key);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  try {
    const res = await fetch(`${GROQ_BASE}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        temperature: opts.temperature ?? 0.2,
        max_tokens: opts.maxTokens ?? 1600,
        ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
        messages: [
          { role: 'system', content: opts.system },
          { role: 'user', content: opts.user },
        ],
      }),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new GroqUnavailable(`Groq HTTP ${res.status}: ${text.slice(0, 300)}`);
    }
    const json = JSON.parse(text) as { choices?: { message?: { content?: string } }[] };
    const content = json.choices?.[0]?.message?.content;
    if (!content) throw new GroqUnavailable('Groq returned an empty response.');
    return content;
  } catch (err) {
    if (err instanceof GroqUnavailable) throw err;
    const message = err instanceof Error ? err.message : String(err);
    throw new GroqUnavailable(controller.signal.aborted ? 'Groq request timed out.' : message);
  } finally {
    clearTimeout(timer);
  }
}

/** groqChat + JSON parse, tolerant of models that wrap JSON in prose or fences. */
export async function groqJson<T>(opts: Omit<ChatOptions, 'json'>): Promise<T> {
  const raw = await groqChat({ ...opts, json: true });
  return parseJsonLoose<T>(raw);
}

export function parseJsonLoose<T>(raw: string): T {
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    if (first >= 0 && last > first) {
      return JSON.parse(cleaned.slice(first, last + 1)) as T;
    }
    throw new GroqUnavailable(`Could not parse model output as JSON: ${cleaned.slice(0, 200)}`);
  }
}
