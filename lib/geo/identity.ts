/**
 * Work out who this business actually is, because the visibility queries in
 * Check 1 are only as good as this. "best in " with no category is a wasted
 * free-tier call.
 *
 * Order of trust:
 *   1. What the user typed into the form (they know their own business)
 *   2. schema.org JSON-LD on the page (the site's own machine-readable claim)
 *   3. og:site_name / <title>
 *   4. An LLM reading the homepage text
 *
 * Every field records where it came from, and that provenance is printed in the
 * report — so if the queries look wrong, the owner can see why and correct it.
 */

import { decodeEntities, type ParsedPage } from './html';
import type { BusinessIdentity } from './types';
import { GroqUnavailable, groqJson } from './providers/groq';
import { domainOf, truncate, uniq } from './util';

type JsonLdNode = Record<string, unknown>;

const BUSINESS_TYPES =
  /organization|localbusiness|store|restaurant|cafe|hotel|dentist|physician|attorney|legalservice|homeandconstructionbusiness|professionalservice|financialservice|realestateagent|medicalbusiness|healthandbeauty|automotivebusiness|sportsactivitylocation|educationalorganization|corporation|ngo|softwareapplication|website/i;

function flattenJsonLd(nodes: unknown[]): JsonLdNode[] {
  const out: JsonLdNode[] = [];
  const visit = (node: unknown, depth = 0) => {
    if (depth > 6 || node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach((n) => visit(n, depth + 1));
      return;
    }
    const obj = node as JsonLdNode;
    out.push(obj);
    if (Array.isArray(obj['@graph'])) visit(obj['@graph'], depth + 1);
  };
  nodes.forEach((n) => visit(n));
  return out;
}

/**
 * JSON-LD lives inside a <script> block, which browsers treat as raw text — so
 * entities written there are never decoded. Real sites do write them: a London
 * bakery's structured data names the business `GAIL&#39;s`, and that string went
 * straight into report headings until this decoded it.
 */
function str(value: unknown): string {
  if (typeof value === 'string') return decodeEntities(value.trim());
  if (Array.isArray(value)) return str(value[0]);
  if (value && typeof value === 'object') {
    const obj = value as JsonLdNode;
    return str(obj.name ?? obj['@value'] ?? '');
  }
  return '';
}

export type StructuredHints = {
  name: string;
  description: string;
  locality: string;
  region: string;
  types: string[];
  siteName: string;
};

export function structuredHints(page: ParsedPage): StructuredHints {
  const nodes = flattenJsonLd(page.jsonLd);
  const hints: StructuredHints = { name: '', description: '', locality: '', region: '', types: [], siteName: '' };

  for (const node of nodes) {
    const type = str(node['@type']);
    if (!type) continue;
    hints.types.push(type);
    if (!BUSINESS_TYPES.test(type)) continue;
    if (!hints.name) hints.name = str(node.name ?? node.legalName);
    if (!hints.description) hints.description = str(node.description);
    const address = node.address as JsonLdNode | undefined;
    if (address && !hints.locality) {
      hints.locality = str(address.addressLocality);
      hints.region = str(address.addressRegion);
    }
  }

  const ogSiteName = page.html.match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)["']/i);
  hints.siteName = decodeEntities(ogSiteName?.[1]?.trim() ?? '');
  return hints;
}

/** Best guess at a business name without any LLM involved. */
function fallbackName(page: ParsedPage, hints: StructuredHints, url: string): { name: string; source: string } {
  if (hints.name) return { name: hints.name, source: 'schema.org JSON-LD on the homepage' };
  if (hints.siteName) return { name: hints.siteName, source: 'og:site_name meta tag' };
  if (page.title) {
    // Titles are usually "Brand | Tagline" or "Tagline - Brand".
    const parts = page.title.split(/\s*[|·—–-]\s*/).filter(Boolean);
    const shortest = parts.sort((a, b) => a.length - b.length)[0];
    if (shortest && shortest.length >= 2) return { name: shortest.trim(), source: '<title> tag on the homepage' };
  }
  const domain = domainOf(url);
  return { name: domain.split('.')[0] ?? domain, source: 'the domain name (nothing better was available)' };
}

type LlmIdentity = {
  business_name?: string;
  category?: string;
  location?: string;
  serves_local_area?: boolean;
  summary?: string;
  named_competitors?: string[];
};

export async function inferIdentity(args: {
  url: string;
  page: ParsedPage;
  extraPages: ParsedPage[];
  overrides: { businessName?: string; whatTheyDo?: string; city?: string };
}): Promise<{ identity: BusinessIdentity; warnings: string[] }> {
  const { url, page, extraPages, overrides } = args;
  const warnings: string[] = [];
  const hints = structuredHints(page);
  const fallback = fallbackName(page, hints, url);

  let llm: LlmIdentity | null = null;
  try {
    const corpus = [page, ...extraPages]
      .map((p) => `--- ${p.url}\nTITLE: ${p.title}\nHEADINGS: ${p.headings.slice(0, 12).map((h) => h.text).join(' | ')}\n${truncate(p.text, 2500)}`)
      .join('\n\n')
      .slice(0, 12_000);

    llm = await groqJson<LlmIdentity>({
      system:
        'You identify what a business is from its website copy. Answer only from the text given. Never invent a location or a competitor that is not stated or strongly implied. Reply with JSON only.',
      user: `Website: ${url}
Structured data on the page says: name="${hints.name}", description="${truncate(hints.description, 300)}", city="${hints.locality}", region="${hints.region}".

Website text:
${corpus}

Return JSON with exactly these keys:
{
  "business_name": "the trading name a customer would use",
  "category": "what kind of business it is, 2-5 words, the words a customer would search e.g. 'emergency plumber', 'independent bookshop', 'B2B payroll software'",
  "location": "the city or town it serves, or empty string if it is not location-bound",
  "serves_local_area": true or false,
  "summary": "one sentence on what they sell and to whom",
  "named_competitors": ["any competitor explicitly named on the site, else empty array"]
}`,
      maxTokens: 600,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    warnings.push(
      err instanceof GroqUnavailable
        ? `Business details were worked out without an LLM (${message}). The search queries in Check 1 may be less accurate — use the form's optional fields to correct them.`
        : `Identity inference failed: ${message}`,
    );
  }

  const provenance: Record<string, string> = {};

  const name = pick(
    [overrides.businessName, 'you typed it into the form'],
    [hints.name, 'schema.org JSON-LD on the homepage'],
    [llm?.business_name, 'read off the homepage by the language model'],
    [hints.siteName, 'og:site_name meta tag'],
    [fallback.name, fallback.source],
  );
  // Sites routinely stuff an SEO title into schema.org `name`, e.g.
  // "Pimlico Plumbers - Property Maintenance Services in London". Dropped into a
  // question that reads "What is <name>?", it produces something no customer
  // would ever type.
  name.value = cleanBusinessName(name.value);
  provenance.name = name.source;

  const category = pick(
    [overrides.whatTheyDo, 'you typed it into the form'],
    [llm?.category, 'read off the website copy by the language model'],
    [hints.description ? truncate(hints.description, 60) : '', 'schema.org description'],
    ['', 'could not be determined'],
  );
  // The category is dropped mid-sentence into the questions put to AI engines
  // ("I need a specialty coffee roaster in London"). Models often title-case it,
  // which reads as a brand name rather than a category and makes the question
  // sound unlike anything a customer would type.
  category.value = lowercaseCategory(category.value);
  provenance.category = category.source;

  const location = pick(
    [overrides.city, 'you typed it into the form'],
    [hints.locality, 'schema.org postal address on the homepage'],
    [llm?.location, 'read off the website copy by the language model'],
    ['', 'no location found — treated as a non-local business'],
  );
  provenance.location = location.source;

  // Strip the town out of the category once, here, rather than in the query
  // builder — the category also appears in the headline verdict and in findings,
  // and fixing only the queries left "a london plumbing services in London"
  // sitting in the first sentence of the report.
  category.value = stripLocation(category.value, location.value);

  const isLocal = Boolean(location.value) && (llm?.serves_local_area ?? true);
  provenance.isLocal = llm
    ? 'language model judgement, cross-checked against whether a location was found'
    : 'inferred from whether a postal address was present';

  const summary = llm?.summary?.trim() || truncate(hints.description || page.metaDescription || page.title, 200);
  provenance.summary = llm?.summary ? 'language model, one sentence from the site copy' : 'the site’s own meta description';

  return {
    warnings,
    identity: {
      name: name.value,
      category: category.value,
      location: location.value,
      isLocal,
      summary,
      namedCompetitors: uniq((llm?.named_competitors ?? []).map((c) => c.trim()).filter(Boolean)).slice(0, 5),
      provenance,
    },
  };
}

/**
 * Reduce an SEO page title to the trading name a customer would say out loud.
 * Keeps short names untouched — plenty of businesses legitimately have a dash or
 * an "and" in the name.
 */
function cleanBusinessName(value: string): string {
  let name = value.trim();
  if (name.length <= 28) return name;

  // "Brand - Tagline" / "Brand | Tagline" / "Brand: Tagline" → "Brand"
  const parts = name.split(/\s+[-|–—:]\s+/).filter(Boolean);
  if (parts.length > 1) {
    const first = parts[0].trim();
    if (first.length >= 3) name = first;
  }

  // Trailing "... in London", "... for Businesses"
  name = name.replace(/\s+(?:in|for|serving|across)\s+[A-Z][\w'&.\s]{2,30}$/, '').trim();

  return name.length >= 3 ? name : value.trim();
}

/** Remove the town name from a category so it isn't stated twice in one phrase. */
function stripLocation(category: string, location: string): string {
  if (!category || !location) return category.trim();
  const town = location.split(',')[0].trim();
  if (town.length < 3) return category.trim();
  const cleaned = category
    .replace(new RegExp(`\\b${town.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), ' ')
    .replace(/\b(in|near|around|based)\b\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned.length >= 3 ? cleaned : category.trim();
}

/** Lowercase a category, keeping acronyms and obvious proper nouns intact. */
function lowercaseCategory(value: string): string {
  if (!value) return value;
  return value
    .split(/\s+/)
    .map((word) => {
      if (word.length <= 4 && word === word.toUpperCase() && /[A-Z]/.test(word)) return word; // B2B, SaaS, UK
      if (/^[A-Z][a-z]+[A-Z]/.test(word)) return word; // WordPress, McDonalds
      return word.toLowerCase();
    })
    .join(' ');
}

function pick(...candidates: [string | undefined, string][]): { value: string; source: string } {
  for (const [value, source] of candidates) {
    if (value && value.trim()) return { value: value.trim(), source };
  }
  return { value: '', source: 'could not be determined' };
}
