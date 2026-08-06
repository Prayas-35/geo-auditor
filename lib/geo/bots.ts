/**
 * The AI crawler registry.
 *
 * The distinction that matters — and that almost no "AI SEO" checker makes — is
 * between **retrieval** crawlers and **training** crawlers:
 *
 *   retrieval: fetches your page so an engine can quote it in an answer *today*.
 *             Blocking one of these makes you uncitable in that product, now.
 *   training:  fetches your page to build a future model's parameters.
 *             Blocking one costs you long-term brand recall, not today's answer.
 *
 * A lot of sites pasted a "block AI bots" snippet in 2023 that hit both. The
 * common, expensive mistake is blocking `OAI-SearchBot` / `Claude-SearchBot` /
 * `PerplexityBot` — the retrieval crawlers — while believing they only opted out
 * of model training. Scoring both categories the same would hide that.
 *
 * User-agent strings are the ones each operator publishes for its crawler. They
 * are used both for robots.txt group matching and for the live edge probe.
 */

import type { BotPurpose } from './types';

export type BotSpec = {
  /** robots.txt user-agent token. */
  token: string;
  operator: string;
  purpose: BotPurpose;
  /** Which consumer product a block actually breaks. Plain language. */
  affects: string;
  /** Full UA string, used for the live request probe. */
  userAgent: string;
  /** Weight inside the crawlability sub-score. Retrieval bots dominate. */
  weight: number;
  /** Send a live request as this bot? Kept small to stay polite. */
  probe: boolean;
  /** Extra nuance printed in the report next to this row. */
  note?: string;
};

const UA = (token: string, version: string, contact: string) =>
  `Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ${token}/${version}; +${contact}`;

export const BOTS: BotSpec[] = [
  /* ---------------------------- retrieval bots ---------------------------- */
  {
    token: 'OAI-SearchBot',
    operator: 'OpenAI',
    purpose: 'retrieval',
    affects: 'Whether ChatGPT can list your site as a source when it searches the web',
    userAgent: UA('OAI-SearchBot', '1.0', 'https://openai.com/searchbot'),
    weight: 3,
    probe: true,
    note: 'Separate from GPTBot. This one is search, not training — blocking it removes you from ChatGPT answers.',
  },
  {
    token: 'ChatGPT-User',
    operator: 'OpenAI',
    purpose: 'retrieval',
    affects: 'Whether ChatGPT can open your page when a user asks it to look at your site',
    userAgent: UA('ChatGPT-User', '1.0', 'https://openai.com/bot'),
    weight: 2,
    probe: false,
  },
  {
    token: 'Claude-SearchBot',
    operator: 'Anthropic',
    purpose: 'retrieval',
    affects: "Whether Claude can cite your site in answers that use web search",
    userAgent: UA('Claude-SearchBot', '1.0', 'Claude-SearchBot@anthropic.com'),
    weight: 3,
    probe: true,
  },
  {
    token: 'Claude-User',
    operator: 'Anthropic',
    purpose: 'retrieval',
    affects: 'Whether Claude can open your page on a user’s behalf',
    userAgent: UA('Claude-User', '1.0', 'Claude-User@anthropic.com'),
    weight: 2,
    probe: false,
  },
  {
    token: 'PerplexityBot',
    operator: 'Perplexity',
    purpose: 'retrieval',
    affects: 'Whether Perplexity can index and cite your site',
    userAgent: UA('PerplexityBot', '1.0', 'https://perplexity.ai/perplexitybot'),
    weight: 3,
    probe: true,
  },
  {
    token: 'Perplexity-User',
    operator: 'Perplexity',
    purpose: 'retrieval',
    affects: 'Whether Perplexity can fetch your page for a specific user question',
    userAgent: UA('Perplexity-User', '1.0', 'https://perplexity.ai/perplexity-user'),
    weight: 2,
    probe: false,
  },
  {
    token: 'Google-Extended',
    operator: 'Google',
    purpose: 'retrieval',
    affects: 'Whether the Gemini app can ground its answers in your site',
    userAgent: '',
    weight: 2,
    probe: false,
    note: 'Not a crawler — a robots.txt permission token. It does NOT affect Google Search or AI Overviews, which use Googlebot.',
  },

  /* ---------------------------- training bots ----------------------------- */
  {
    token: 'GPTBot',
    operator: 'OpenAI',
    purpose: 'training',
    affects: "Whether future OpenAI models learn your brand exists",
    userAgent: UA('GPTBot', '1.2', 'https://openai.com/gptbot'),
    weight: 1,
    probe: true,
    note: 'Blocking this is a legitimate business choice. It costs long-term brand recall, not today’s citations.',
  },
  {
    token: 'ClaudeBot',
    operator: 'Anthropic',
    purpose: 'training',
    affects: 'Whether future Anthropic models learn your brand exists',
    userAgent: UA('ClaudeBot', '1.0', 'claudebot@anthropic.com'),
    weight: 1,
    probe: false,
  },
  {
    token: 'anthropic-ai',
    operator: 'Anthropic (legacy token)',
    purpose: 'training',
    affects: 'Legacy opt-out token still honoured by some tooling',
    userAgent: '',
    weight: 0.5,
    probe: false,
  },
  {
    token: 'Applebot-Extended',
    operator: 'Apple',
    purpose: 'training',
    affects: 'Whether Apple Intelligence / Siri summaries can learn from your site',
    userAgent: '',
    weight: 0.5,
    probe: false,
  },
  {
    token: 'CCBot',
    operator: 'Common Crawl',
    purpose: 'training',
    affects: 'The open web dataset most open-source models train on',
    userAgent: 'CCBot/2.0 (https://commoncrawl.org/faq/)',
    weight: 0.5,
    probe: false,
  },
  {
    token: 'meta-externalagent',
    operator: 'Meta',
    purpose: 'training',
    affects: 'Whether Meta AI (WhatsApp / Instagram assistants) learns from your site',
    userAgent: '',
    weight: 0.5,
    probe: false,
  },
];

/** Googlebot is handled separately: it gates Google AI Overviews *and* Search. */
export const GOOGLEBOT: BotSpec = {
  token: 'Googlebot',
  operator: 'Google',
  purpose: 'retrieval',
  affects: 'Google AI Overviews and AI Mode — they read the normal Search index, so Googlebot is the gate',
  userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  weight: 4,
  // Deliberately not probed: most WAFs verify Googlebot by reverse DNS, so a
  // request from this machine claiming to be Googlebot gets refused *correctly*.
  // Probing it would manufacture a false "you are blocking Google" finding.
  probe: false,
};

export const RETRIEVAL_BOTS = BOTS.filter((b) => b.purpose === 'retrieval');
export const TRAINING_BOTS = BOTS.filter((b) => b.purpose === 'training');

/** Headers that indicate a CDN/WAF made the block decision, not the origin. */
export function detectEdgeVendor(headers: Record<string, string>): string | null {
  const server = (headers.server ?? '').toLowerCase();
  if (headers['cf-ray'] || headers['cf-mitigated'] || server.includes('cloudflare')) return 'Cloudflare';
  if (headers['x-akamai-transformed'] || server.includes('akamai')) return 'Akamai';
  if (headers['x-sucuri-id']) return 'Sucuri';
  if (headers['x-vercel-id'] || server.includes('vercel')) return 'Vercel';
  if (headers['x-amz-cf-id']) return 'AWS CloudFront';
  if (server.includes('imperva') || headers['x-iinfo']) return 'Imperva';
  if (server.includes('fastly') || headers['x-served-by']?.includes('cache-')) return 'Fastly';
  return null;
}

/** Vendor-specific instruction for un-blocking AI retrieval bots. */
export function edgeFixHint(vendor: string | null): string {
  switch (vendor) {
    case 'Cloudflare':
      return 'In Cloudflare: Security → Bots → turn OFF "Block AI bots" (or edit the AI Scrapers and Crawlers managed rule) and check Security → WAF → Custom rules for a rule matching AI user agents.';
    case 'Vercel':
      return 'In Vercel: Firewall → check for a managed "AI bots" or bot-protection rule and allow the retrieval crawlers listed above.';
    case 'Akamai':
      return 'In Akamai: Bot Manager → review the AI/Chatbot crawler category and set the listed retrieval crawlers to Allow.';
    case 'AWS CloudFront':
      return 'In AWS: check the WAF web ACL attached to this distribution for a bot-control rule group blocking AI crawlers.';
    default:
      return 'Ask whoever manages your hosting or CDN/firewall whether an "AI bot blocking" rule is switched on, and ask them to allow the retrieval crawlers listed above.';
  }
}
