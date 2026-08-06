/**
 * HTML → structured facts, using cheerio. Nothing here makes a judgement about
 * the site; it only reports what is in the markup.
 */

import * as cheerio from 'cheerio';
import { countWords, domainOf, isSameSite } from './util';

export type OutboundLink = {
  href: string;
  domain: string;
  anchor: string;
  /** Heuristic credibility tier used by the citation signal. */
  tier: 'authority' | 'press' | 'general' | 'social';
};

export type ParsedPage = {
  url: string;
  html: string;
  title: string;
  metaDescription: string;
  /** Contents of <meta name="robots"> plus any x-robots-tag we were handed. */
  robotsDirectives: string[];
  canonical: string;
  jsonLd: unknown[];
  headings: { level: number; text: string }[];
  /** Visible text of the whole document, nav/footer/script removed. */
  text: string;
  wordCount: number;
  /** Body paragraphs long enough to judge, in document order. */
  paragraphs: string[];
  internalLinks: string[];
  outboundLinks: OutboundLink[];
  /** Facts we look for specifically when diffing raw vs rendered HTML. */
  keyFacts: { phones: string[]; emails: string[]; prices: string[] };
};

/**
 * Chrome to remove before judging content quality.
 *
 * This list earns its length. Without it, a Shopify storefront's basket drawer
 * and its visually-hidden "Regular price / Sale price" labels get counted as
 * prose — which showed up as a 15-point keyword-stuffing penalty for the phrase
 * "regular price" on a bakery's website. Screen-reader-only text and cart
 * furniture are interface, not content, and no AI engine is going to cite them.
 *
 * Note what is deliberately NOT stripped: elements with "price" in the class
 * name. Real prices in text are among the most citable facts a business has, so
 * they stay. The boilerplate around them is handled by requiring prose-length
 * sentences in the statistics signal instead.
 */
const STRIP_SELECTORS = [
  'script',
  'style',
  'noscript',
  'template',
  'svg',
  'iframe',
  'nav',
  'header',
  'footer',
  'form',
  'select',
  'option',
  'button',
  '[hidden]',
  '[aria-hidden="true"]',
  '[role="navigation"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  '[role="dialog"]',
  '.visually-hidden',
  '.sr-only',
  '.screen-reader-text',
  '.skip-link',
  '[class*="cookie"]',
  '[id*="cookie"]',
  '[class*="cart-drawer"]',
  '[class*="mini-cart"]',
  '[id*="cart-drawer"]',
  '[class*="announcement"]',
  '[class*="newsletter"]',
  '[class*="breadcrumb"]',
  '[class*="pagination"]',
].join(',');

/**
 * Where the actual content lives. Preferring <main> over <body> is what stops
 * navigation menus and footers from dominating the word counts and the
 * raw-vs-rendered comparison.
 */
const CONTENT_ROOTS = ['main', '[role="main"]', '#main', '#content', '#main-content', '.main-content', 'article'];

function contentRoot($: cheerio.CheerioAPI): cheerio.Cheerio<never> {
  for (const selector of CONTENT_ROOTS) {
    const candidate = $(selector).first();
    if (candidate.length > 0 && countWords(candidate.text()) >= 120) {
      return candidate as unknown as cheerio.Cheerio<never>;
    }
  }
  return $('body') as unknown as cheerio.Cheerio<never>;
}

/**
 * Sites hand-write HTML entities into places browsers never decode — notably
 * inside JSON-LD script blocks, which is raw text. That is how a real bakery ends
 * up named `GAIL&#39;s` in a report. Decode with the parser rather than a regex.
 */
export function decodeEntities(value: string): string {
  if (!value || !value.includes('&')) return value;
  try {
    return cheerio.load(`<span>${value}</span>`)('span').text();
  } catch {
    return value;
  }
}

const AUTHORITY_TLDS = ['.gov', '.gov.uk', '.edu', '.ac.uk', '.who.int', '.europa.eu'];
const PRESS_DOMAINS = [
  'bbc.co.uk', 'bbc.com', 'theguardian.com', 'nytimes.com', 'ft.com', 'reuters.com',
  'forbes.com', 'techcrunch.com', 'wired.com', 'economist.com', 'telegraph.co.uk',
  'independent.co.uk', 'wsj.com', 'bloomberg.com', 'nature.com', 'sciencedirect.com',
  'pubmed.ncbi.nlm.nih.gov', 'arxiv.org', 'statista.com', 'gartner.com', 'mckinsey.com',
];
const SOCIAL_DOMAINS = [
  'facebook.com', 'instagram.com', 'x.com', 'twitter.com', 'linkedin.com', 'tiktok.com',
  'youtube.com', 'pinterest.com', 'whatsapp.com', 'threads.net',
];

function linkTier(domain: string): OutboundLink['tier'] {
  if (AUTHORITY_TLDS.some((t) => domain.endsWith(t))) return 'authority';
  if (PRESS_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) return 'press';
  if (SOCIAL_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) return 'social';
  return 'general';
}

export function parsePage(url: string, html: string, extraRobotsHeader?: string): ParsedPage {
  const $ = cheerio.load(html);

  const title = decodeEntities($('head title').first().text().trim());
  const metaDescription = decodeEntities(($('meta[name="description"]').attr('content') ?? '').trim());
  const canonical = ($('link[rel="canonical"]').attr('href') ?? '').trim();

  const robotsDirectives: string[] = [];
  $('meta[name="robots"], meta[name="googlebot"]').each((_, el) => {
    const content = ($(el).attr('content') ?? '').trim();
    const name = ($(el).attr('name') ?? '').trim();
    if (content) robotsDirectives.push(`<meta name="${name}" content="${content}">`);
  });
  if (extraRobotsHeader) robotsDirectives.push(`X-Robots-Tag: ${extraRobotsHeader}`);

  const jsonLd: unknown[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).contents().text();
    try {
      jsonLd.push(JSON.parse(raw));
    } catch {
      /* malformed JSON-LD is itself uninteresting for this audit — skip */
    }
  });

  const headings: { level: number; text: string }[] = [];
  $('h1, h2, h3').each((_, el) => {
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    if (text) headings.push({ level: Number(el.tagName.slice(1)), text });
  });

  // Links must be collected before we strip nav/footer, or we lose most of them.
  const internalLinks: string[] = [];
  const outboundSeen = new Map<string, OutboundLink>();
  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    if (!href || href.startsWith('#') || /^(mailto|tel|javascript):/i.test(href)) return;
    let abs: string;
    try {
      abs = new URL(href, url).toString();
    } catch {
      return;
    }
    if (!/^https?:/i.test(abs)) return;
    if (isSameSite(abs, url)) {
      internalLinks.push(abs.split('#')[0]);
      return;
    }
    const domain = domainOf(abs);
    if (!domain || outboundSeen.has(domain + href)) return;
    outboundSeen.set(domain + href, {
      href: abs,
      domain,
      anchor: $(el).text().replace(/\s+/g, ' ').trim().slice(0, 120),
      tier: linkTier(domain),
    });
  });

  const $body = cheerio.load(html);
  $body(STRIP_SELECTORS).remove();
  const root = contentRoot($body);
  const text = decodeEntities(root.text().replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim());

  const paragraphs: string[] = [];
  root.find('p, li, blockquote, dd, figcaption, td').each((_, el) => {
    const t = $body(el).text().replace(/\s+/g, ' ').trim();
    if (countWords(t) >= 18) paragraphs.push(decodeEntities(t));
  });
  // Some sites build paragraphs out of divs. Fall back so we aren't blind to them.
  if (paragraphs.length < 3) {
    root.find('div, section, article').each((_, el) => {
      const $el = $body(el);
      if ($el.children('div, section, article, p').length > 0) return;
      const t = $el.text().replace(/\s+/g, ' ').trim();
      if (countWords(t) >= 25 && countWords(t) <= 250) paragraphs.push(decodeEntities(t));
    });
  }

  const bodyText = `${text} ${html}`;
  // Phone numbers come primarily from tel: links, which are unambiguous. Text
  // matching is a fallback and demands a real separator, because a bare digit run
  // matches CSS and JS decimals — "0.714285705" was being reported to a bakery as
  // a phone number missing from their HTML.
  const telHrefs: string[] = [];
  $('a[href^="tel:"]').each((_, el) => {
    const raw = ($(el).attr('href') ?? '').replace(/^tel:/i, '').trim();
    if (raw) telHrefs.push(raw);
  });
  const textPhones = (
    bodyText.match(/(?:\+\d{1,3}[\s.-]?)?(?:\(0\d{2,4}\)|0\d{2,4})[\s.-]\d{3,4}[\s.-]?\d{3,4}\b/g) ?? []
  )
    .map((s) => s.trim())
    .filter((s) => {
      const digits = s.replace(/\D/g, '');
      return digits.length >= 10 && digits.length <= 15;
    });
  const phones = dedupe([...telHrefs, ...textPhones]).slice(0, 5);
  const emails = dedupe(bodyText.match(/[\w.+-]+@[\w-]+\.[\w.-]{2,}/g) ?? []).slice(0, 5);
  const prices = dedupe(text.match(/(?:[£$€]\s?\d[\d,]*(?:\.\d{2})?)|(?:\d[\d,]*\s?(?:GBP|USD|EUR))/g) ?? []).slice(0, 8);

  return {
    url,
    html,
    title,
    metaDescription,
    robotsDirectives,
    canonical,
    jsonLd,
    headings,
    text,
    wordCount: countWords(text),
    paragraphs: dedupe(paragraphs).slice(0, 120),
    internalLinks: dedupe(internalLinks),
    outboundLinks: [...outboundSeen.values()],
    keyFacts: { phones, emails, prices },
  };
}

function dedupe(items: string[]): string[] {
  return [...new Set(items.map((i) => i.trim()).filter(Boolean))];
}

/** True when a robots directive would keep the page out of Google's index. */
export function hasNoindex(directives: string[]): { noindex: boolean; source?: string } {
  for (const d of directives) {
    if (/\bnoindex\b/i.test(d)) return { noindex: true, source: d };
  }
  return { noindex: false };
}

/**
 * Pick a handful of additional pages worth reading for content quality.
 * Ranked by how likely they are to hold the substance an AI engine would cite.
 */
export function pickKeyPages(page: ParsedPage, limit = 4): string[] {
  const scored = page.internalLinks
    .map((link) => {
      const path = safePath(link).toLowerCase();
      if (!path || path === '/') return null;
      // Skip things with no prose worth judging.
      if (/\.(pdf|jpg|jpeg|png|gif|webp|svg|zip|mp4|xml|css|js)$/.test(path)) return null;
      if (/\/(cart|checkout|basket|login|signin|register|account|privacy|terms|cookie)/.test(path)) return null;
      // Gift cards and single product listings carry price furniture, not prose.
      if (/gift-?card|\/products?\/[^/]+\/?$/.test(path) && !/menu|service/.test(path)) return null;
      let weight = 0;
      if (/(about|our-story|who-we-are|team)/.test(path)) weight = 9;
      else if (/(service|what-we-do|solution|treatment|menu|collections)/.test(path)) weight = 8;
      else if (/(pricing|price|packages|plans|fees|rates)/.test(path)) weight = 10;
      else if (/(faq|questions|guide|how-it-works|process)/.test(path)) weight = 7;
      else if (/(case-stud|portfolio|work|results|testimonial|review)/.test(path)) weight = 6;
      else if (/(blog|news|insight|resource|article)\/[^/]+/.test(path)) weight = 4;
      else if (/(contact|location|find-us)/.test(path)) weight = 3;
      else weight = 1;
      // Prefer shallow pages; deep archive URLs are usually noise.
      const depth = path.split('/').filter(Boolean).length;
      return { link, weight: weight - Math.max(0, depth - 2) };
    })
    .filter((x): x is { link: string; weight: number } => x !== null && x.weight > 1)
    .sort((a, b) => b.weight - a.weight);

  const out: string[] = [];
  const seenPaths = new Set<string>();
  for (const { link } of scored) {
    const p = safePath(link);
    if (seenPaths.has(p)) continue;
    seenPaths.add(p);
    out.push(link);
    if (out.length >= limit) break;
  }
  return out;
}

function safePath(link: string): string {
  try {
    return new URL(link).pathname;
  } catch {
    return '';
  }
}
