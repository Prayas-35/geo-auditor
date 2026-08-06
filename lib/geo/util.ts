/** Small shared helpers. No audit logic lives here. */

export function normaliseUrl(input: string): string {
  let raw = input.trim();
  if (!raw) throw new Error('Please enter a website URL.');
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`"${input}" doesn't look like a website address.`);
  }
  if (!/^https?:$/.test(parsed.protocol)) {
    throw new Error('Only http:// and https:// addresses can be audited.');
  }
  parsed.hash = '';
  return parsed.toString();
}

/** example.com from https://www.example.com/path — www stripped, lowercased. */
export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/**
 * Are these the same business? Compares registrable-ish domain so that
 * `blog.acme.com` counts as `acme.com` but `acme.com.competitor.net` does not.
 */
export function isSameSite(candidate: string, target: string): boolean {
  const a = domainOf(candidate.startsWith('http') ? candidate : `https://${candidate}`);
  const b = domainOf(target.startsWith('http') ? target : `https://${target}`);
  if (!a || !b) return false;
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

export function countWords(text: string): number {
  const m = text.trim().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu);
  return m ? m.length : 0;
}

export function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}

export function clamp(value: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, value));
}

export function round(value: number, dp = 0): number {
  const f = 10 ** dp;
  return Math.round(value * f) / f;
}

/** fetch with a hard timeout, never throws on network error — returns a result object. */
export type FetchResult = {
  ok: boolean;
  status: number | null;
  finalUrl: string;
  body: string;
  headers: Record<string, string>;
  error?: string;
  elapsedMs: number;
};

export async function safeFetch(
  url: string,
  opts: { userAgent?: string; timeoutMs?: number; method?: 'GET' | 'HEAD'; maxBytes?: number } = {},
): Promise<FetchResult> {
  const { userAgent, timeoutMs = 20_000, method = 'GET', maxBytes = 3_000_000 } = opts;
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        // Default to a real browser UA. Bot-UA probes override this explicitly.
        'user-agent':
          userAgent ??
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'accept-language': 'en-GB,en;q=0.9',
      },
      cache: 'no-store',
    });
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    let body = '';
    if (method !== 'HEAD') {
      const text = await res.text();
      body = text.length > maxBytes ? text.slice(0, maxBytes) : text;
    }
    return {
      ok: res.ok,
      status: res.status,
      finalUrl: res.url || url,
      body,
      headers,
      elapsedMs: Date.now() - started,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      status: null,
      finalUrl: url,
      body: '',
      headers: {},
      error: controller.signal.aborted ? `Timed out after ${timeoutMs}ms` : message,
      elapsedMs: Date.now() - started,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Run promise-returning thunks with bounded concurrency, preserving order. */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await fn(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

export function uniq<T>(items: T[]): T[] {
  return [...new Set(items)];
}
