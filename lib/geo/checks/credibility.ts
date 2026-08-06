/**
 * Check 3 — Citation-Worthiness.
 *
 * Checks 1 and 2 answer "can they find you". This one answers "once found, why
 * would an engine quote you instead of the next result".
 *
 * Structure: five reproducible signals (signals.ts) plus two language-model
 * judgements that cannot be done with a regex —
 *
 *   1. specificity  — could a competitor's website say this exact sentence?
 *                     This operationalises Google's own guidance that unique,
 *                     non-commodity, first-hand content is the highest-leverage
 *                     thing a site owner can do for AI features.
 *   2. rewrites     — the copy-pasteable fix, applying the paper's highest-effect
 *                     techniques to the site's own worst paragraphs.
 *
 * Hard rule enforced in the prompts: the model must never invent a statistic, a
 * customer quote, or an award. Where a real number is needed it leaves a
 * bracketed placeholder for the owner to fill in. A fabricated number in a
 * business-facing report is worse than no advice at all.
 */

import type { ParsedPage } from '../html';
import { GroqUnavailable, groqJson } from '../providers/groq';
import type { BusinessIdentity, CredibilityResult, ParagraphRewrite } from '../types';
import { countWords, truncate } from '../util';
import {
  citationSignal,
  detectStuffing,
  quotationSignal,
  readabilitySignal,
  statisticsSignal,
  type AnalysedPage,
} from './signals';

const VAGUE_RE =
  /\b(many|a lot of|lots of|numerous|several|various|countless|a wide range|a range of|significant|substantial|a number of|a variety of|high quality|top quality|best in class|industry[- ]leading|market[- ]leading|world[- ]class|cutting[- ]edge|state[- ]of[- ]the[- ]art|unrivall?ed|second to none|competitive prices|affordable|wide selection|years of experience|decades of experience)\b/i;
const FIGURE_RE = /\d{1,3}(?:\.\d+)?\s?%|[£$€]\s?\d|\b\d{1,3}(?:,\d{3})+\b|\b\d+(?:\.\d+)?x\b|\b(?:19|20)\d{2}\b/;

export async function runCredibility(args: {
  pages: ParsedPage[];
  identity: BusinessIdentity;
  onLog?: (message: string) => void;
}): Promise<{ result: CredibilityResult; warnings: string[] }> {
  const { identity, onLog } = args;
  const warnings: string[] = [];
  const analysed: AnalysedPage[] = args.pages.map((page) => ({ page }));

  onLog?.(`Scoring the writing on ${analysed.length} page(s) against the techniques measured in the KDD 2024 GEO paper…`);

  const signals = [
    quotationSignal(analysed),
    statisticsSignal(analysed),
    citationSignal(analysed),
    readabilitySignal(analysed),
  ];
  const stuffing = detectStuffing(analysed, identity.name);

  /* ------------------------- LLM judgement: specificity ------------------- */
  const sample = pickRepresentative(analysed);
  let commodityVerdict: CredibilityResult['commodityVerdict'] = {
    available: false,
    unavailableReason: 'Not attempted.',
    specificityScore: 0,
    reasoning: '',
    genericClaims: [],
    firstHandClaims: [],
  };

  if (sample.length === 0) {
    commodityVerdict = {
      available: false,
      unavailableReason: 'There was not enough body text on the site to judge.',
      specificityScore: 0,
      reasoning: '',
      genericClaims: [],
      firstHandClaims: [],
    };
  } else {
    onLog?.('Asking a language model whether a competitor could say the same things…');
    try {
      const verdict = await groqJson<{
        specificity_score?: number;
        reasoning?: string;
        generic_claims?: string[];
        first_hand_claims?: string[];
      }>({
        system:
          'You judge whether website copy contains information that only this specific business could have written, or whether it is interchangeable marketing language. Quote only text that appears verbatim in the input. Never invent examples. Reply with JSON only.',
        user: `Business: ${identity.name} — ${identity.summary || identity.category}

Website copy:
${sample.map((s, i) => `[${i + 1}] ${s.text}`).join('\n\n')}

Judge how much of this copy is first-hand and specific to this business versus interchangeable with any competitor in the same industry.

Return JSON:
{
  "specificity_score": 0-100 (0 = every sentence could appear on any competitor's site, 100 = full of first-hand detail, named specifics, own data, own process),
  "reasoning": "2-3 sentences, plain English, addressed to the business owner",
  "generic_claims": ["up to 4 short verbatim quotes from the copy above that any competitor could also claim"],
  "first_hand_claims": ["up to 3 short verbatim quotes that are genuinely specific to this business, empty array if none"]
}`,
        maxTokens: 900,
      });

      commodityVerdict = {
        available: true,
        specificityScore: clampScore(verdict.specificity_score),
        reasoning: (verdict.reasoning ?? '').trim(),
        genericClaims: verifyQuotes(verdict.generic_claims ?? [], sample),
        firstHandClaims: verifyQuotes(verdict.first_hand_claims ?? [], sample),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      warnings.push(`The "could a competitor say this?" judgement was skipped: ${message}`);
      commodityVerdict = {
        available: false,
        unavailableReason:
          err instanceof GroqUnavailable
            ? `No language model was available (${message}). This section is empty rather than estimated.`
            : message,
        specificityScore: 0,
        reasoning: '',
        genericClaims: [],
        firstHandClaims: [],
      };
    }
  }

  /* ----------------------------- LLM rewrites ---------------------------- */
  const targets = pickRewriteTargets(analysed);
  let rewrites: ParagraphRewrite[] = [];
  if (targets.length > 0) {
    onLog?.(`Writing replacement copy for the ${targets.length} weakest paragraphs…`);
    try {
      rewrites = await generateRewrites(targets, identity);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      warnings.push(`Rewritten paragraphs could not be generated: ${message}`);
    }
  }

  return {
    warnings,
    result: {
      pagesAnalysed: analysed.map(({ page }) => ({
        url: page.url,
        words: page.wordCount,
        title: page.title || '(no title)',
      })),
      signals,
      stuffing,
      commodityVerdict,
      rewrites,
    },
  };
}

/* -------------------------------------------------------------------------- */

function clampScore(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

/**
 * Guard against the model paraphrasing instead of quoting. A "verbatim quote"
 * that isn't in the source text would be presented to a business owner as
 * something they wrote, so anything that doesn't match is dropped.
 */
function verifyQuotes(quotes: string[], sample: { text: string }[]): string[] {
  const haystack = sample
    .map((s) => s.text)
    .join(' ')
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return quotes
    .map((q) => q.trim().replace(/^["“]|["”]$/g, ''))
    .filter((q) => q.length > 10)
    .filter((q) => haystack.includes(q.toLowerCase().replace(/\s+/g, ' ')))
    .slice(0, 4);
}

function pickRepresentative(pages: AnalysedPage[]): { pageUrl: string; text: string }[] {
  const out: { pageUrl: string; text: string }[] = [];
  for (const { page } of pages) {
    const best = page.paragraphs
      .filter((p) => countWords(p) >= 20 && countWords(p) <= 160)
      .slice(0, 4);
    for (const text of best) out.push({ pageUrl: page.url, text });
    if (out.length >= 10) break;
  }
  return out.slice(0, 10);
}

type RewriteTarget = { pageUrl: string; text: string; issues: string[] };

/** The paragraphs where the paper's techniques have the most room to work. */
function pickRewriteTargets(pages: AnalysedPage[], limit = 3): RewriteTarget[] {
  const candidates: (RewriteTarget & { weight: number })[] = [];

  for (const { page } of pages) {
    const hasOutbound = page.outboundLinks.some((l) => l.tier !== 'social');
    for (const text of page.paragraphs) {
      const words = countWords(text);
      if (words < 25 || words > 140) continue;
      const issues: string[] = [];
      if (VAGUE_RE.test(text)) issues.push('vague quantity words instead of a number');
      if (!FIGURE_RE.test(text)) issues.push('no concrete figure');
      if (!/[“"]/.test(text)) issues.push('nothing quoted from a named person');
      if (!hasOutbound) issues.push('no supporting outside source anywhere on the page');
      if (issues.length < 2) continue;
      candidates.push({
        pageUrl: page.url,
        text,
        issues,
        // Prefer paragraphs that are both weak and prominent (early on the page).
        weight: issues.length * 2 + (page.paragraphs.indexOf(text) < 4 ? 2 : 0),
      });
    }
  }

  const seen = new Set<string>();
  return candidates
    .sort((a, b) => b.weight - a.weight)
    .filter((c) => {
      const key = c.text.slice(0, 60);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, limit)
    .map(({ pageUrl, text, issues }) => ({ pageUrl, text, issues }));
}

async function generateRewrites(
  targets: RewriteTarget[],
  identity: BusinessIdentity,
): Promise<ParagraphRewrite[]> {
  const out: ParagraphRewrite[] = [];

  for (const target of targets) {
    const result = await groqJson<{ rewrite?: string; technique?: string; needs_owner_input?: boolean }>({
      system: `You rewrite website paragraphs so that AI search engines are more likely to quote them.

Apply these techniques, which were measured to increase how often a source is cited in AI-generated answers (Aggarwal et al., KDD 2024):
- Statistics: replace vague quantity words with a specific number.
- Quotation: attribute a claim to a named person where the paragraph implies one.
- Cite sources: point a factual claim at a verifiable outside source.

ABSOLUTE RULES:
- Never invent a number, a date, a customer name, a quote, an award, or a source. Not even a plausible one.
- Where a real number or name is needed, write a placeholder in square brackets that tells the owner exactly what to supply, e.g. [your actual number of completed installations] or [name and job title of the customer who said this].
- Keep the business's own voice and roughly the same length.
- Plain British English. No marketing superlatives.
Reply with JSON only.`,
      user: `Business: ${identity.name} — ${identity.summary || identity.category}
Page: ${target.pageUrl}
Problems found in this paragraph: ${target.issues.join('; ')}

Original paragraph:
"""
${target.text}
"""

Return JSON:
{
  "rewrite": "the rewritten paragraph, with [bracketed placeholders] wherever a real figure or name is required",
  "technique": "one sentence naming which of the techniques you applied and what it changes",
  "needs_owner_input": true if the rewrite contains any [bracketed placeholder]
}`,
      maxTokens: 900,
      temperature: 0.3,
    });

    const rewrite = (result.rewrite ?? '').trim();
    if (!rewrite) continue;
    out.push({
      pageUrl: target.pageUrl,
      original: truncate(target.text, 600),
      issues: target.issues,
      rewrite,
      technique: (result.technique ?? '').trim(),
      needsOwnerInput: result.needs_owner_input ?? /\[[^\]]{6,}\]/.test(rewrite),
    });
  }

  return out;
}
