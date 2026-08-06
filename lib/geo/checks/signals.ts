/**
 * Deterministic content signals for Check 3 (Citation-Worthiness).
 *
 * Each signal here corresponds to a content technique that Aggarwal et al.,
 * "GEO: Generative Engine Optimization" (KDD 2024, arXiv:2311.09735) measured as
 * changing a source's visibility inside AI-generated answers. Their reported
 * effect sizes are what set the weights in scoring.ts:
 *
 *   Quotation Addition   +25-40%   ← `quotations`
 *   Statistics Addition  +24-37%   ← `statistics`
 *   Cite Sources         +22-30%   ← `citations`
 *   Fluency Optimization +15-30%   ← `readability` (a proxy; see note below)
 *   Keyword Stuffing      flat/neg ← `stuffing` (a penalty, not a signal)
 *
 * `readability` is an admitted proxy: Flesch Reading Ease measures sentence and
 * word length, not the "fluency" the paper optimised with an LLM rewrite. It is
 * therefore weighted below the top three, and the report says so.
 *
 * No LLM calls in this file — everything here is reproducible and free.
 */

import rs from 'text-readability';
import type { ContentSignal } from '../types';
import type { ParsedPage } from '../html';
import { clamp, countWords, round, truncate } from '../util';

export type AnalysedPage = { page: ParsedPage };

/* -------------------------------------------------------------------------- */
/* helpers                                                                     */
/* -------------------------------------------------------------------------- */

const VAGUE_QUANTIFIERS = [
  'many', 'a lot of', 'lots of', 'plenty of', 'numerous', 'several', 'various',
  'countless', 'a wide range', 'a range of', 'significant', 'substantial',
  'a number of', 'most', 'a variety of', 'multiple', 'some of the best',
  'years of experience', 'decades of experience', 'thousands of', 'hundreds of',
  'high quality', 'top quality', 'best in class', 'industry leading',
  'industry-leading', 'market leading', 'market-leading', 'world class',
  'world-class', 'cutting edge', 'cutting-edge', 'state of the art',
  'state-of-the-art', 'unrivalled', 'unrivaled', 'second to none',
  'competitive prices', 'affordable prices', 'wide selection', 'fast turnaround',
];

/**
 * Cues that a quote has a source attached. Deliberately excludes bare dashes:
 * an earlier version counted "—" as attribution, which made almost every quoted
 * string on a page read as attributed. A dash only counts when a capitalised name
 * follows it, handled by NAME_AFTER_DASH below.
 */
const ATTRIBUTION_CUES = [
  'according to', ' said', 'says ', 'told us', 'told the', 'explains', 'explained',
  'reported', 'writes', 'wrote', 'research from', 'study by', 'survey by',
  'as reported by', 'in an interview',
];

/** "— Sarah Mitchell, homeowner" or "- Dr J Patel". */
const NAME_AFTER_DASH = /[—–-]\s*(?:[A-Z][a-z']+|[A-Z]\.?)(?:\s+[A-Z][a-z']+){0,3}\s*(?:,|$|\n)/;

function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z“"'(])/)
    .map((s) => s.trim())
    .filter((s) => countWords(s) >= 4);
}

/**
 * A "concrete figure" is a number that carries a verifiable claim: a percentage,
 * a price, a count with a unit, a rating, a duration, a year.
 *
 * Deliberately excludes bare small integers ("3 easy steps"), phone numbers and
 * postcodes, because those inflate the count without adding a citable fact.
 */
const FIGURE_PATTERNS: { name: string; re: RegExp }[] = [
  { name: 'percentage', re: /\b\d{1,3}(?:\.\d+)?\s?%/g },
  { name: 'price', re: /[£$€]\s?\d[\d,]*(?:\.\d{1,2})?(?:\s?(?:k|m|bn|million|billion))?/gi },
  { name: 'multiplier', re: /\b\d+(?:\.\d+)?x\b/gi },
  { name: 'rating', re: /\b\d(?:\.\d)?\s?(?:\/\s?5|out of 5|stars?)\b/gi },
  { name: 'large count', re: /\b\d{1,3}(?:,\d{3})+\b/g },
  { name: 'count with unit', re: /\b\d[\d,.]*\+?\s?(?:customers|clients|patients|users|members|reviews|projects|installations|students|orders|employees|staff|locations|branches|units|homes|businesses|companies|hours|days|weeks|months|years|minutes|miles|km|kg|tonnes|sq\s?ft|m2|litres|liters)\b/gi },
  { name: 'year', re: /\b(?:since|est\.?|established(?:\s+in)?|founded(?:\s+in)?)\s+(?:19|20)\d{2}\b/gi },
];

function findFigures(text: string): { value: string; type: string }[] {
  const out: { value: string; type: string }[] = [];
  for (const { name, re } of FIGURE_PATTERNS) {
    for (const m of text.matchAll(re)) out.push({ value: m[0].trim(), type: name });
  }
  return out;
}

/** Saturating 0-100 curve: `target` hits 100, 0 hits 0, concave in between. */
function saturate(value: number, target: number): number {
  if (value <= 0) return 0;
  return clamp(round(100 * Math.min(1, Math.sqrt(value / target)), 0));
}

/* -------------------------------------------------------------------------- */
/* signals                                                                     */
/* -------------------------------------------------------------------------- */

export function statisticsSignal(pages: AnalysedPage[]): ContentSignal {
  const totalWords = pages.reduce((s, p) => s + p.page.wordCount, 0) || 1;
  const figures: { pageUrl: string; value: string; type: string; sentence: string }[] = [];
  const vagueHits: { pageUrl: string; phrase: string; sentence: string }[] = [];
  let listPriceHits = 0;

  for (const { page } of pages) {
    const seenOnPage = new Set<string>();
    for (const sentence of sentences(page.text)) {
      // A figure only counts as a citable statistic when it sits inside an actual
      // sentence. Two guards, both learned from real sites:
      //   - at least 10 words: "Sourdough £4.50" is a price list, not a statistic.
      //   - at most 60 words: a product grid has no punctuation, so the whole grid
      //     arrives as one run-on "sentence" and smuggles 40 prices past the first
      //     guard. On a real bakery site that scored 34 figures per 1,000 words.
      //   - at most 3 figures per sentence, so no single passage can carry the score.
      const words = countWords(sentence);
      const isProse = words >= 10 && words <= 60;
      let figuresInSentence = 0;
      for (const f of findFigures(sentence)) {
        if (!isProse || figuresInSentence >= 3) {
          listPriceHits += 1;
          continue;
        }
        // Repeating the same figure on one page adds no new citable fact.
        const key = `${f.type}:${f.value.toLowerCase()}`;
        if (seenOnPage.has(key)) continue;
        seenOnPage.add(key);
        figuresInSentence += 1;
        figures.push({ pageUrl: page.url, value: f.value, type: f.type, sentence: truncate(sentence, 220) });
      }
      if (!isProse) continue;
      const lower = sentence.toLowerCase();
      for (const phrase of VAGUE_QUANTIFIERS) {
        if (lower.includes(phrase)) {
          vagueHits.push({ pageUrl: page.url, phrase, sentence: truncate(sentence, 220) });
          break;
        }
      }
    }
  }

  const per1000 = (figures.length / totalWords) * 1000;
  // Target: 6 distinct in-sentence figures per 1,000 words. Roughly the density of
  // a well-sourced trade-press article; stated openly so it can be argued with.
  const score = saturate(per1000, 6);

  const examples = [
    ...vagueHits.slice(0, 4).map((v) => ({
      pageUrl: v.pageUrl,
      snippet: v.sentence,
      note: `Uses the vague quantity "${v.phrase}" where a real number would be citable.`,
    })),
    ...figures.slice(0, 3).map((f) => ({
      pageUrl: f.pageUrl,
      snippet: f.sentence,
      note: `Good — contains a concrete ${f.type} ("${f.value}") an AI answer can quote.`,
    })),
  ];

  return {
    id: 'statistics',
    label: 'Concrete numbers instead of vague claims',
    score,
    math: `${figures.length} distinct figures inside real sentences across ${totalWords.toLocaleString()} words = ${round(per1000, 1)} per 1,000 words. Target is 6 per 1,000 → score ${score}/100. ${vagueHits.length} sentences use a vague quantity word instead.${
      listPriceHits > 0
        ? ` (${listPriceHits} figures in price lists and menus were not counted — a price list is not a citable statistic.)`
        : ''
    }`,
    examples,
  };
}

export function quotationSignal(pages: AnalysedPage[]): ContentSignal {
  const attributed: { pageUrl: string; snippet: string }[] = [];
  const unattributed: { pageUrl: string; snippet: string }[] = [];

  for (const { page } of pages) {
    const quoteRe = /[“"']([^“”"']{40,400})[”"']/g;
    for (const m of page.text.matchAll(quoteRe)) {
      const quote = m[1];
      // Look 160 chars either side of the quote for an attribution cue.
      const start = Math.max(0, (m.index ?? 0) - 160);
      const window = page.text.slice(start, (m.index ?? 0) + m[0].length + 160);
      const hasCue =
        ATTRIBUTION_CUES.some((cue) => window.toLowerCase().includes(cue)) || NAME_AFTER_DASH.test(window);
      const record = { pageUrl: page.url, snippet: truncate(quote, 200) };
      if (hasCue) attributed.push(record);
      else unattributed.push(record);
    }
    // <cite> markup is evidence of one properly attributed quote on the page. It
    // is counted once, not once per occurrence — repeated markup is a template,
    // not three separate named sources.
    if (/<cite[\s>]/i.test(page.html)) {
      attributed.push({ pageUrl: page.url, snippet: '(a quote marked up with a <cite> attribution in the page HTML)' });
    }
  }

  // Target: 3 attributed quotes across the sampled pages. Unattributed quotes earn
  // a little credit — the words exist, they just have nobody's name on them — but
  // their contribution is capped so a wall of anonymous testimonials cannot reach
  // full marks. A real bakery had 18 unattributed customer reviews and scored
  // 100/100 before this cap, which inverted the actual finding.
  const UNATTRIBUTED_CAP = 0.6;
  const unattributedCredit = Math.min(UNATTRIBUTED_CAP, unattributed.length * 0.15);
  const score = saturate(attributed.length + unattributedCredit, 3);

  const examples =
    attributed.length + unattributed.length === 0
      ? [
          {
            pageUrl: pages[0]?.page.url ?? '',
            snippet: '(no quoted material found on any page we read)',
            note: 'Nothing on the site is phrased as a quote from a named person — no customer, no member of staff, no third party.',
          },
        ]
      : [
          ...attributed.slice(0, 3).map((q) => ({
            pageUrl: q.pageUrl,
            snippet: q.snippet,
            note: 'Good — a quote with an attribution nearby.',
          })),
          ...unattributed.slice(0, 3).map((q) => ({
            pageUrl: q.pageUrl,
            snippet: q.snippet,
            note: 'Quoted text with no named source nearby. An engine cannot tell who said it, so it is far less likely to repeat it.',
          })),
        ];

  return {
    id: 'quotations',
    label: 'Quotes from named people',
    score,
    math: `${attributed.length} attributed + ${unattributed.length} unattributed quotes found. Unattributed count for 0.15 each, capped at ${UNATTRIBUTED_CAP} in total (${round(unattributedCredit, 2)} awarded). Target is 3 attributed → score ${score}/100.`,
    examples,
  };
}

export function citationSignal(pages: AnalysedPage[]): ContentSignal {
  // General third-party links (a supplier, a partner, a payment provider) are
  // weak evidence, and their contribution is capped at 2 points. Otherwise a
  // storefront's dozen marketing links score the same as citing a regulator,
  // which is not what "cite your sources" means.
  const weights = { authority: 3, press: 2, general: 0.5, social: 0 } as const;
  const GENERAL_CAP = 2;

  const links = pages.flatMap(({ page }) =>
    page.outboundLinks.map((l) => ({ ...l, pageUrl: page.url })),
  );
  const deduped = [...new Map(links.map((l) => [l.domain + l.href, l])).values()];
  const generalRaw = deduped.filter((l) => l.tier === 'general').length * weights.general;
  const generalPoints = Math.min(GENERAL_CAP, generalRaw);
  const weighted =
    deduped.filter((l) => l.tier === 'authority').length * weights.authority +
    deduped.filter((l) => l.tier === 'press').length * weights.press +
    generalPoints;
  const nonSocial = deduped.filter((l) => l.tier !== 'social');

  // Target: 6 weighted points, e.g. two authority links, or three press links.
  const score = saturate(weighted, 6);

  const examples =
    nonSocial.length === 0
      ? [
          {
            pageUrl: pages[0]?.page.url ?? '',
            snippet: `${deduped.length} outbound links found, ${deduped.length - nonSocial.length} of them to social media, 0 to a third-party source.`,
            note: 'The site never points at evidence outside itself, so every claim on it is unverifiable from the page alone.',
          },
        ]
      : nonSocial.slice(0, 5).map((l) => ({
          pageUrl: l.pageUrl,
          snippet: `${l.anchor || '(no anchor text)'} → ${l.domain}`,
          note: `Outbound link to a ${l.tier} source.`,
        }));

  return {
    id: 'citations',
    label: 'Links to outside sources that back up claims',
    score,
    math: `${deduped.length} unique outbound links: ${count(deduped, 'authority')} authority (×3), ${count(deduped, 'press')} press (×2), ${count(deduped, 'general')} general (×0.5, capped at ${GENERAL_CAP} points total${
      generalRaw > GENERAL_CAP ? `, so ${round(generalRaw, 1)} was capped to ${GENERAL_CAP}` : ''
    }), ${count(deduped, 'social')} social (×0) = ${round(weighted, 1)} weighted points. Target is 6 → score ${score}/100.`,
    examples,
  };
}

function count(links: { tier: string }[], tier: string): number {
  return links.filter((l) => l.tier === tier).length;
}

export function readabilitySignal(pages: AnalysedPage[]): ContentSignal {
  const corpus = pages
    .flatMap(({ page }) => page.paragraphs)
    .join(' ')
    .slice(0, 40_000);

  if (countWords(corpus) < 60) {
    return {
      id: 'readability',
      label: 'How easy the writing is to follow',
      score: 0,
      math: `Only ${countWords(corpus)} words of body text were found — too little to score, and too little for an AI engine to quote.`,
      examples: [
        {
          pageUrl: pages[0]?.page.url ?? '',
          snippet: truncate(corpus, 200) || '(almost no body text)',
          note: 'There is not enough written content here to be worth citing.',
        },
      ],
    };
  }

  let ease = 50;
  let grade = 10;
  try {
    ease = rs.fleschReadingEase(corpus);
    grade = rs.fleschKincaidGrade(corpus);
  } catch {
    /* fall through with neutral defaults */
  }

  // Full marks for 55-80 (plain business English). Below that, taper linearly to
  // zero at 15 — a proportional curve was far too kind, scoring genuinely hard
  // college-level prose (ease 46) at 92/100.
  let score: number;
  if (ease >= 55 && ease <= 80) score = 100;
  else if (ease < 55) score = clamp(round(((ease - 15) / 40) * 100));
  else score = clamp(round(100 - (ease - 80) * 2));

  const hardest = [...pages.flatMap(({ page }) => page.paragraphs.map((p) => ({ p, url: page.url })))]
    .filter((x) => countWords(x.p) > 25)
    .map((x) => ({ ...x, ease: safeEase(x.p) }))
    .sort((a, b) => a.ease - b.ease)[0];

  return {
    id: 'readability',
    label: 'How easy the writing is to follow',
    score,
    math: `Flesch Reading Ease ${round(ease, 1)} (reading age ~grade ${round(grade, 1)}) across ${countWords(corpus).toLocaleString()} words of body text. Full marks for 55-80, tapering to zero at 15 → score ${score}/100.`,
    examples: hardest
      ? [
          {
            pageUrl: hardest.url,
            snippet: truncate(hardest.p, 260),
            note: `Hardest paragraph on the site (reading ease ${round(hardest.ease, 1)}). ${
              hardest.ease < 30
                ? 'Long sentences and long words — engines summarising this have to do more work, and the paper found harder-to-read sources get picked less.'
                : 'This is within a reasonable range.'
            }`,
          },
        ]
      : [],
  };
}

function safeEase(text: string): number {
  try {
    return rs.fleschReadingEase(text);
  } catch {
    return 50;
  }
}

/* -------------------------------------------------------------------------- */
/* penalty                                                                     */
/* -------------------------------------------------------------------------- */

const STOPWORDS = new Set([
  'the', 'and', 'for', 'you', 'your', 'our', 'with', 'that', 'this', 'are', 'from',
  'have', 'has', 'was', 'will', 'can', 'all', 'not', 'but', 'they', 'their', 'more',
  'out', 'get', 'his', 'her', 'its', 'about', 'into', 'over', 'been', 'when', 'what',
  'who', 'how', 'why', 'where', 'which', 'also', 'than', 'then', 'them', 'were',
  'would', 'could', 'should', 'there', 'here', 'each', 'any', 'one', 'two', 'use',
]);

/**
 * Interface and commerce vocabulary. A phrase containing one of these is
 * furniture, not a stuffed keyword: "regular price" appearing 140 times on a
 * storefront is the product template, and penalising the owner for it would be a
 * false accusation.
 */
const COMMERCE_NOISE =
  /\b(price|prices|sale|unit|basket|cart|checkout|quantity|gbp|usd|eur|sold|stock|shipping|delivery|vat|tax|add|view|shop|buy|order|select|option|variant|size|colour|color|sku|login|log|sign|account|menu|close|open|next|previous|page|read|more|click|here|home|search|filter|sort|serves|feeds|includes|contains|available|suitable|allergen|allergens|ingredients|portion|portions)\b/i;

export function detectStuffing(
  pages: AnalysedPage[],
  brandName: string,
): { detected: boolean; penalty: number; phrases: { phrase: string; count: number; per1000Words: number }[] } {
  const totalWords = pages.reduce((s, p) => s + p.page.wordCount, 0) || 1;
  const brandTokens = new Set(
    brandName
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length > 2),
  );

  const tokens = pages
    .flatMap(({ page }) => page.text.toLowerCase().match(/[a-z][a-z'-]+/g) ?? [])
    .filter((t) => t.length > 2);

  const counts = new Map<string, number>();
  for (const n of [2, 3]) {
    for (let i = 0; i + n <= tokens.length; i += 1) {
      const gram = tokens.slice(i, i + n);
      // Ignore phrases that are mostly filler or that are just the brand name.
      if (gram.every((t) => STOPWORDS.has(t) || brandTokens.has(t))) continue;
      if (gram.some((t) => brandTokens.has(t)) && gram.length === 2) continue;
      const phrase = gram.join(' ');
      if (COMMERCE_NOISE.test(phrase)) continue;
      counts.set(phrase, (counts.get(phrase) ?? 0) + 1);
    }
  }

  // A phrase repeating more than 6× per 1,000 words is well beyond natural prose.
  // Started at 4 and raised: product-spec phrasing that repeats across a catalogue
  // ("box serves", "suitable for") was tripping it, and accusing an owner of
  // keyword stuffing for a product template is a false finding.
  const threshold = Math.max(6, (6 * totalWords) / 1000);
  const phrases = [...counts.entries()]
    .filter(([, c]) => c >= threshold)
    .map(([phrase, c]) => ({ phrase, count: c, per1000Words: round((c / totalWords) * 1000, 1) }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  // Cap the penalty at 15 points: stuffing measured flat-to-negative in the
  // paper, so it deserves a real penalty but should not dominate the score.
  const worst = phrases[0]?.per1000Words ?? 0;
  const penalty = phrases.length === 0 ? 0 : clamp(round(Math.min(15, (worst - 6) * 2.5)), 0, 15);

  return { detected: penalty > 0, penalty, phrases };
}
