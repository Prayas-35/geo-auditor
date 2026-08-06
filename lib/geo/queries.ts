/**
 * The query set for Check 1.
 *
 * Three tiers, because "am I visible in AI search" is really three different
 * questions with three different business meanings:
 *
 *   brand      — someone already knows your name and asks about you.
 *                Failing here is the emergency: the engine can't even confirm
 *                you exist to a customer who typed your name.
 *   discovery  — nobody mentions your name. This is where new customers come
 *                from, and where a business that "ranks #1 on Google" most often
 *                turns out to be completely absent.
 *   comparison — the shortlist moment, including price. Being missing here means
 *                you're excluded from the decision after being considered.
 *
 * Queries are phrased the way a person talks to a chatbot, not as keywords,
 * because that is what the engine actually receives.
 */

import type { BusinessIdentity, QueryTier } from './types';

export type PlannedQuery = { query: string; tier: QueryTier; rationale: string };

export function buildQuerySet(identity: BusinessIdentity): PlannedQuery[] {
  const { name, category, location, isLocal, namedCompetitors } = identity;
  // Already lowercased and de-duplicated against the location by identity.ts, so
  // "london plumbing services" + "London" arrives here as "plumbing services".
  const cat = category || 'business';
  const where = location ? ` in ${location}` : '';
  const queries: PlannedQuery[] = [];

  /* ------------------------------- brand -------------------------------- */
  queries.push({
    query: `What is ${name}${where ? `,${where.replace(' in', ' based in')}` : ''}? What do they do?`,
    tier: 'brand',
    rationale:
      'The most basic test there is. If the engine answers this without citing your own website, it is describing your business using someone else’s words.',
  });

  queries.push({
    query: `Is ${name}${where} any good? What do customers say about them?`,
    tier: 'brand',
    rationale:
      'Reputation questions are extremely common in AI chat. Whoever gets cited here controls how your business is described to a buyer.',
  });

  /* ----------------------------- discovery ------------------------------ */
  if (isLocal && location) {
    queries.push({
      query: `I need ${aOrAn(singular(cat))} in ${location}. Who are the best ones and why?`,
      tier: 'discovery',
      rationale:
        'The single most valuable question for a local business, and the one where being absent costs real money. Your name is not in the question — you have to be found, not looked up. Phrased the way a person actually talks to a chatbot rather than as keywords.',
    });
  } else {
    queries.push({
      query: `I'm looking for ${cat}. What are the best options and why?`,
      tier: 'discovery',
      rationale:
        'The category question with no brand name in it. This is where buyers who have never heard of you would discover you — or not. Phrased the way a real buyer asks a chatbot.',
    });
  }

  queries.push({
    query: `What should I look for when choosing ${aOrAn(singular(cat))}${where}?`,
    tier: 'discovery',
    rationale:
      'An advice question, not a shopping question. Engines answering these lean heavily on whoever has written genuinely useful guidance — it is the cheapest kind of visibility to earn.',
  });

  /* ---------------------------- comparison ------------------------------ */
  const rival = namedCompetitors[0];
  queries.push({
    query: rival
      ? `How does ${name} compare to ${rival}?`
      : `How does ${name} compare to other ${plural(cat)}${where}? What are the alternatives?`,
    tier: 'comparison',
    rationale: rival
      ? `Your own website names ${rival} as a comparison point, so buyers will ask this. Being absent from your own comparison question hands the answer to them.`
      : 'The shortlist question. If the engine can name alternatives to you but cannot cite you, you are the one being compared against, unfavourably.',
  });

  queries.push({
    // Not "how much does an independent bookshop cost" — you don't buy the
    // business, you buy from it. Asking what they charge works for a shop, a
    // trade and a software vendor alike.
    query: `What do ${plural(cat)}${where} typically charge?`,
    tier: 'comparison',
    rationale:
      'Price questions are where AI answers are most confident and most consequential. If your prices are not readable on your site, the engine quotes someone else’s.',
  });

  return queries;
}

/**
 * "independent bookshop" -> "independent bookshops". Only the head noun changes.
 * Singularises first, because sites describe themselves in both forms and
 * pluralising "plumbing services" directly produced "plumbing serviceses".
 */
function plural(category: string): string {
  const words = singular(category).trim().split(/\s+/);
  const last = words[words.length - 1];
  if (!last) return category;
  if (/(s|x|z|ch|sh)$/i.test(last)) words[words.length - 1] = `${last}es`;
  else if (/[^aeiou]y$/i.test(last)) words[words.length - 1] = last.replace(/y$/i, 'ies');
  else words[words.length - 1] = `${last}s`;
  return words.join(' ');
}

/** "emergency plumbers" -> "emergency plumber". Good enough for query text. */
function singular(category: string): string {
  const words = category.trim().split(/\s+/);
  const last = words[words.length - 1];
  if (/(ies)$/i.test(last)) words[words.length - 1] = last.replace(/ies$/i, 'y');
  else if (/(ses|xes|zes|ches|shes)$/i.test(last)) words[words.length - 1] = last.replace(/es$/i, '');
  else if (/[^s]s$/i.test(last) && !/ss$/i.test(last)) words[words.length - 1] = last.replace(/s$/i, '');
  return words.join(' ');
}

function aOrAn(word: string): string {
  const trimmed = word.trim();
  const first = trimmed.split(/\s+/)[0] ?? '';
  // Initialisms are read letter by letter, so "SEO" and "MOT" take "an" despite
  // starting with a consonant. Letters whose names begin with a vowel sound.
  const isInitialism = first.length <= 4 && first === first.toUpperCase() && /^[A-Z]+$/.test(first);
  const vowelSound = isInitialism ? /^[AEFHILMNORSX]/.test(first) : /^[aeiou]/i.test(trimmed);
  return vowelSound ? `an ${word}` : `a ${word}`;
}
