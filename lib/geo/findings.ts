/**
 * Findings: turning measurements into things a business owner can act on.
 *
 * Every finding must satisfy three constraints, enforced by the `Finding` type
 * and by review of this file:
 *   - `whatWeFound` names the actual page/value/line. Nothing that would read the
 *     same for a different website is allowed.
 *   - `evidence` carries the raw observation, so the owner can verify it.
 *   - `fix.copyPaste` hands over the change rather than describing it, wherever
 *     the fix is text. Where a real number is needed, the placeholder says so.
 *
 * `basis` is the defence of the check itself and is printed in the report.
 */

import { edgeFixHint, RETRIEVAL_BOTS } from './bots';
import type {
  AuditReport,
  BotVerdict,
  BusinessIdentity,
  CrawlabilityResult,
  CredibilityResult,
  Finding,
  VisibilityResult,
} from './types';
import { round, truncate, uniq } from './util';

const BASIS = {
  botSplit:
    'Each engine operator publishes separate crawlers for retrieval (fetching a page to cite it in an answer now) and for model training. Blocking the retrieval crawler removes you from that product’s answers immediately; blocking the training crawler only affects future models. Most "block AI bots" snippets pasted in 2023 hit both.',
  edge:
    'robots.txt is a request; a CDN or firewall rule is enforcement. A site can allow every AI crawler in robots.txt while its firewall returns 403 to all of them. The owner cannot see this from inside their own browser.',
  google:
    'Google Search Central states that AI Overviews and AI Mode are built on the normal Search index via Googlebot — there is no separate AI crawler to satisfy and no AI-specific file to add. So the requirement is ordinary indexability.',
  render:
    'Google renders JavaScript before indexing. The AI crawlers run by OpenAI, Anthropic and Perplexity are far less reliable at it, so content that only exists after scripts run is content they may never read.',
  visibility:
    'Direct observation: the same questions a customer would type, run through a live search-grounded engine, recording which pages it actually retrieved to build its answer.',
  sourcePool:
    'Which *kind* of page an engine retrieves for a question tells you where visibility is won. If the sources are directories and forums rather than business websites, no amount of on-site work will get you cited — you have to be present in those sources.',
  quotation:
    'Aggarwal et al., "GEO: Generative Engine Optimization" (KDD 2024, arXiv:2311.09735) measured Quotation Addition as the largest single lift in citation share, roughly +25-40% across two generative engines.',
  statistics:
    'Aggarwal et al. (KDD 2024) measured Statistics Addition — replacing vague quantity words with concrete numbers — at roughly +24-37% citation share.',
  citations:
    'Aggarwal et al. (KDD 2024) measured Cite Sources at roughly +22-30%, with the largest gains going to lower-ranked sites — which is most small businesses.',
  readability:
    'Aggarwal et al. (KDD 2024) measured Fluency Optimisation at roughly +15-30%. Flesch Reading Ease is used here as a rough proxy for it.',
  commodity:
    'Google Search Central names unique, non-commodity, first-hand content as the highest-leverage thing a site owner can do for AI features — above any technical trick.',
  stuffing:
    'Aggarwal et al. (KDD 2024) tested Keyword Stuffing and found it flat to negative — on Perplexity it performed worse than making no change at all. It is a classic SEO tactic that does not transfer to AI answers.',
};

/** Domains that are source *pools* rather than competing businesses. */
const AGGREGATOR_PATTERNS: { re: RegExp; kind: string; howToAppear: string }[] = [
  { re: /reddit\.com/i, kind: 'community forum', howToAppear: 'Answer questions in the relevant subreddit as a named local expert. Do not astroturf — engines and moderators both punish it.' },
  { re: /quora\.com|stackexchange\.com|stackoverflow\.com|mumsnet\.com/i, kind: 'Q&A forum', howToAppear: 'Answer real questions in your specialism under your own name and business.' },
  { re: /trustpilot\.com|yelp\.|feefo\.com|reviews\.io|google\.com\/maps|goo\.gl\/maps/i, kind: 'review platform', howToAppear: 'Claim your profile and ask recent customers for reviews. Engines quote review platforms heavily for "is X any good" questions.' },
  { re: /yell\.com|thomsonlocal|cylex|checkatrade|ratedpeople|mybuilder|bark\.com|houzz\.|thumbtack|angi\.com|tripadvisor|opentable|booking\.com|justeat|deliveroo/i, kind: 'directory', howToAppear: 'Claim and complete your listing. These pages get retrieved constantly for "best X in Y" questions.' },
  { re: /wikipedia\.org|wikidata\.org/i, kind: 'encyclopaedia', howToAppear: 'Not something to game. Being covered by press first is what eventually makes a page possible.' },
  { re: /companieshouse\.gov\.uk|gov\.uk|\.gov$|\.gov\//i, kind: 'government record', howToAppear: 'Make sure your public records are accurate and current.' },
  { re: /facebook\.com|instagram\.com|linkedin\.com|x\.com|twitter\.com|tiktok\.com|youtube\.com/i, kind: 'social profile', howToAppear: 'Keep the profile complete and current — engines use it to confirm you are a real, trading business.' },
  { re: /news|bbc\.|guardian|times|telegraph|independent|gazette|chronicle|herald|advertiser|express|mail\.co\.uk/i, kind: 'news/press', howToAppear: 'Local and trade press coverage is one of the most reliable ways into AI answers.' },
];

function classifyDomain(domain: string): { kind: string; howToAppear: string } | null {
  for (const p of AGGREGATOR_PATTERNS) {
    if (p.re.test(domain)) return { kind: p.kind, howToAppear: p.howToAppear };
  }
  return null;
}

/* -------------------------------------------------------------------------- */

export function buildFindings(args: {
  target: { url: string; domain: string };
  identity: BusinessIdentity;
  visibility: VisibilityResult;
  crawlability: CrawlabilityResult;
  credibility: CredibilityResult;
}): Finding[] {
  return [
    ...crawlabilityFindings(args.crawlability, args.target),
    ...visibilityFindings(args.visibility, args.identity, args.target),
    ...credibilityFindings(args.credibility, args.identity),
  ];
}

/* ------------------------------ crawlability ------------------------------ */

function crawlabilityFindings(
  c: CrawlabilityResult,
  target: { url: string; domain: string },
): Finding[] {
  const findings: Finding[] = [];
  const byToken = new Map(c.bots.map((b) => [b.bot, b]));

  /* --- robots.txt blocks on retrieval crawlers --- */
  // Google-Extended is deliberately excluded and handled on its own below. It is
  // a permission token rather than a crawler, and it gates only the Gemini app —
  // not Googlebot, and therefore not AI Overviews. Lumping it in produced a
  // critical finding headlined "your website tells Google not to read it" on a
  // site whose robots.txt allows Googlebot in full. That is simply untrue.
  const robotsBlocked = RETRIEVAL_BOTS.filter((s) => s.token !== 'Google-Extended')
    .map((s) => byToken.get(s.token))
    .filter((v): v is BotVerdict => Boolean(v) && v!.robots === 'blocked');

  const googleExtended = byToken.get('Google-Extended');
  if (googleExtended?.robots === 'blocked') {
    findings.push({
      id: 'google-extended-blocked',
      check: 'crawlability',
      severity: 'medium',
      title: 'The Gemini app is not allowed to use your site in its answers',
      whatWeFound: `${c.robotsTxt.url} blocks \`Google-Extended\` with the line \`${
        googleExtended.robotsRule ?? 'Disallow: /'
      }\`.${
        c.contentSignals.cdnManaged
          ? ' Your robots.txt is marked as managed by Cloudflare, so this was almost certainly switched on by your hosting setup rather than written by you.'
          : ''
      }`,
      whyItMatters:
        'To be clear about what this does and does not do: Google-Extended has no effect on Google Search, and none on AI Overviews — those run on the ordinary Search index through Googlebot, which your site allows in full. What it does control is whether the standalone Gemini app and Google\'s generative products may use your content when answering. So you are visible in Google\'s AI answers inside Search, and invisible to people who ask Gemini directly. That may well be the trade you want; it is worth knowing you have made it.',
      evidence: [
        {
          kind: 'table',
          label: 'What is and is not affected',
          columns: ['Surface', 'Can it use your site?', 'Controlled by'],
          rows: [
            ['Google Search results', c.google.googlebotAllowed ? 'Yes' : 'No', 'Googlebot'],
            ['Google AI Overviews / AI Mode', c.google.googlebotAllowed ? 'Yes' : 'No', 'Googlebot (same index as Search)'],
            ['The Gemini app', 'No', 'Google-Extended — currently blocked'],
          ],
        },
      ],
      fix: {
        summary:
          'Only change this if you want the Gemini app to be able to cite you. Remove the Google-Extended block; it will not affect anything else.',
        steps: [
          c.contentSignals.cdnManaged
            ? 'Your robots.txt is generated by Cloudflare, so edit it there rather than in the file — the file will be overwritten. Look under Security for the AI crawler / AI content signals controls.'
            : 'Delete the two lines shown above from your robots.txt.',
          'Leave the training-crawler blocks (GPTBot, ClaudeBot, CCBot) alone unless you also want to be used for model training — they are a separate decision.',
        ],
        copyPaste: [
          {
            label: 'Replace the Google-Extended block with this to allow Gemini',
            language: 'text',
            content: 'User-agent: Google-Extended\nAllow: /',
          },
        ],
        whoDoesIt: 'Your hosting provider',
        timeEstimate: '10 minutes',
      },
      impact: 2,
      effort: 1,
      basis:
        'Google documents Google-Extended as a permission token controlling use of content in Gemini Apps and Vertex AI generative answers, explicitly separate from Googlebot and from Search indexing. Reporting it as "Google is blocked" would misstate what it does.',
    });
  }

  if (robotsBlocked.length > 0) {
    const operators = uniq(robotsBlocked.map((b) => b.operator));
    findings.push({
      id: 'robots-blocks-retrieval',
      check: 'crawlability',
      severity: 'critical',
      title: `Your website tells ${operators.join(', ')} not to read it`,
      whatWeFound: `${c.robotsTxt.url} contains rules that block ${robotsBlocked
        .map((b) => b.bot)
        .join(', ')}. These are the crawlers that fetch your pages so an AI assistant can quote you in an answer — not the ones used for AI training. ${
        robotsBlocked.map((b) => `${b.bot} is stopped by the line \`${b.robotsRule ?? 'Disallow: /'}\``).join('. ')
      }.`,
      whyItMatters: `"robots.txt" is a text file on your website that tells automated visitors which pages they may read. Right now it turns away the crawlers that ${operators.join(
        ' and ',
      )} use to answer customer questions. The effect is that those assistants physically cannot open your website, so they answer questions about your market using your competitors' pages instead. This is almost always accidental — the usual cause is a "block AI bots" snippet added a couple of years ago that blocked both training and retrieval crawlers without distinguishing between them.`,
      evidence: [
        {
          kind: 'code',
          label: `Your current ${c.robotsTxt.url}`,
          language: 'text',
          value: truncate(c.robotsTxt.body ?? '(empty)', 1800),
        },
        {
          kind: 'table',
          label: 'What each blocked crawler costs you',
          columns: ['Crawler', 'Run by', 'Blocking it means'],
          rows: robotsBlocked.map((b) => [b.bot, b.operator, b.affects]),
        },
      ],
      fix: {
        summary:
          'Add an explicit permission group for each retrieval crawler. A crawler obeys only the group that names it, so these groups override any blanket block without you having to remove it.',
        steps: [
          `Open ${c.robotsTxt.url} (it is usually a file called robots.txt in the top level of your website).`,
          'Paste the block below at the end of the file. Do not delete what is already there.',
          'Save, then reload the URL in a browser to confirm the new lines are live.',
          'If you deliberately want to stay out of AI *training*, leave your GPTBot/ClaudeBot/CCBot rules exactly as they are — the block below only permits retrieval.',
        ],
        copyPaste: [
          {
            label: 'Add to robots.txt',
            language: 'text',
            content: retrievalAllowBlock(),
          },
        ],
        whoDoesIt: 'Your web developer',
        timeEstimate: '10 minutes',
      },
      impact: 5,
      effort: 1,
      basis: BASIS.botSplit,
    });
  }

  /* --- live edge / firewall blocking --- */
  const edgeBlocked = c.bots.filter((b) => b.probe?.blockedAtEdge);
  if (edgeBlocked.length > 0) {
    const vendor = c.edgeVendor;
    findings.push({
      id: 'edge-blocks-ai-bots',
      check: 'crawlability',
      severity: 'critical',
      title: 'Your hosting or firewall is turning AI crawlers away, even though robots.txt allows them',
      whatWeFound: `We requested ${target.url} several times, changing only how the request identified itself. A normal browser was served the page (HTTP ${c.google.httpStatus}). Requests identifying as ${edgeBlocked
        .map((b) => b.bot)
        .join(', ')} were refused (${edgeBlocked.map((b) => `${b.bot}: HTTP ${b.probe?.status ?? 'no response'}`).join(', ')}). Your robots.txt does not block these crawlers, so the refusal is coming from your server, CDN or firewall.`,
      whyItMatters: `This is the failure mode nobody catches, because it is invisible from your own browser: your website works perfectly for people and refuses AI assistants. A "block AI scrapers" switch${
        vendor ? ` — we can see you are behind ${vendor}, where this is often on by default` : ' at your CDN'
      } does exactly this. It cannot be fixed by editing your website; it has to be changed in the hosting or CDN control panel.`,
      evidence: [
        {
          kind: 'table',
          label: 'Same URL, same moment, different identity',
          columns: ['Request identified as', 'HTTP response'],
          rows: [
            ['A normal web browser (Chrome)', `${c.google.httpStatus ?? 'no response'} — page served`],
            ...c.bots
              .filter((b) => b.probe)
              .map((b) => [`${b.bot} (${b.operator})`, `${b.probe?.status ?? 'no response'}${b.probe?.blockedAtEdge ? ' — refused' : ' — page served'}`]),
          ],
        },
        {
          kind: 'text',
          label: 'Honest caveat on this finding',
          value:
            'Some firewalls verify a crawler by checking the IP address it comes from, not just its name. Our test requests come from an ordinary machine, so a firewall doing strict verification would refuse them too — and a real crawler from the right IP range might get through. That makes this a strong signal, not proof. It takes about a minute to confirm: check your CDN or hosting control panel for an "AI bots" or "AI scrapers" blocking rule.',
        },
      ],
      fix: {
        summary: `Find the AI-bot blocking rule in your hosting/CDN control panel and allow the retrieval crawlers. ${edgeFixHint(vendor)}`,
        steps: [
          'Log in to whoever serves your website (your CDN, or your hosting control panel).',
          edgeFixHint(vendor),
          'Also check for any custom firewall rule matching user-agent text like "GPTBot", "AI", "bot" or "crawler".',
          'Re-run this audit afterwards — the table above should show the page being served to every crawler.',
        ],
        whoDoesIt: 'Your hosting provider',
        timeEstimate: '15-30 minutes, mostly finding the right screen',
      },
      impact: 5,
      effort: 2,
      basis: BASIS.edge,
    });
  }

  /* --- Content-Signal declaration --- */
  const cs = c.contentSignals;
  if (cs.present) {
    const askedOutOfAnswers = cs.aiInput === 'no';
    findings.push({
      id: 'content-signal',
      check: 'crawlability',
      severity: askedOutOfAnswers ? 'critical' : 'low',
      title: askedOutOfAnswers
        ? 'Your website formally asks not to be used in AI answers'
        : `Your website carries a machine-readable AI permissions notice${cs.cdnManaged ? ' added by your CDN' : ''}`,
      whatWeFound: `${c.robotsTxt.url} contains the line \`${cs.raw}\` under \`User-agent: ${cs.group}\`. In plain terms: classic search indexing is ${
        cs.search === 'no' ? 'refused' : cs.search === 'yes' ? 'permitted' : 'not addressed'
      }, use of your content in AI-generated answers is ${
        cs.aiInput === 'no' ? 'refused' : cs.aiInput === 'yes' ? 'permitted' : 'not addressed either way'
      }, and AI model training is ${
        cs.aiTrain === 'no' ? 'refused' : cs.aiTrain === 'yes' ? 'permitted' : 'not addressed'
      }.${cs.cdnManaged ? ' The block is marked as managed by Cloudflare, which means it was almost certainly switched on by your hosting setup rather than written by you.' : ''}`,
      whyItMatters: askedOutOfAnswers
        ? 'This is a formal declaration that your content may not be used in AI-generated answers — a legal reservation of rights, not just a technical block. Engines that honour it will exclude you from answers even though they can read your pages perfectly well. If someone chose this deliberately, fine. If your CDN switched it on by default, you have opted out of AI search without deciding to.'
        : 'This is a newer robots.txt convention that states, in machine-readable form, what AI systems may do with your content, and doubles as an express reservation of rights under EU copyright law. It is worth knowing it is there and that it says what you want it to say — particularly if your hosting provider added it for you. As it stands it permits your content to be referenced, which is what you want for AI visibility.',
      evidence: [
        {
          kind: 'code',
          label: 'The declaration on your site',
          language: 'text',
          value: `User-agent: ${cs.group}\n${cs.raw}`,
        },
        {
          kind: 'table',
          label: 'What each part permits',
          columns: ['Signal', 'Value', 'Meaning in plain English'],
          rows: [
            ['search', cs.search ?? 'not set', 'Whether classic search engines may index you and show links'],
            ['ai-input', cs.aiInput ?? 'not set', 'Whether your content may be used to build an AI-generated answer — this is the one that governs AI search visibility'],
            ['ai-train', cs.aiTrain ?? 'not set', 'Whether your content may be used to train future AI models'],
            ['use', cs.use ?? 'not set', '"reference" means it may be cited and linked, not reproduced wholesale'],
          ],
        },
      ],
      fix: askedOutOfAnswers
        ? {
            summary: 'Decide whether you meant to opt out of AI answers. If not, change ai-input to yes.',
            steps: [
              'If your robots.txt is marked as CDN-managed, the switch is in your CDN dashboard, not the file — editing the file directly will be overwritten.',
              'In Cloudflare: Security → Settings → look for the AI content signals / AI crawl control option.',
              'Set ai-input=yes to allow your content to be used in AI answers. You can keep ai-train=no if you do not want to be used for model training — the two are independent.',
            ],
            copyPaste: [
              {
                label: 'What the line should say to allow AI answers but refuse training',
                language: 'text',
                content: 'User-agent: *\nContent-Signal: search=yes,ai-input=yes,ai-train=no,use=reference\nAllow: /',
              },
            ],
            whoDoesIt: 'Your hosting provider',
            timeEstimate: '10 minutes',
          }
        : undefined,
      impact: askedOutOfAnswers ? 5 : 1,
      effort: 1,
      basis:
        'The Content-Signal robots.txt extension is applied by default across Cloudflare-fronted sites and expresses permissions that a Disallow rule does not. `ai-input` specifically governs use of the content in generative answers, so it is the one directive that speaks directly to AI search visibility rather than to crawling.',
    });
  }

  /* --- Google eligibility --- */
  if (!c.google.googlebotAllowed || c.google.noindex) {
    findings.push({
      id: 'google-index-blocked',
      check: 'crawlability',
      severity: 'critical',
      title: c.google.noindex
        ? 'Your homepage is marked "do not list in search results"'
        : 'Your website tells Google’s crawler to stay out',
      whatWeFound: c.google.noindex
        ? `The homepage carries a "noindex" instruction: ${c.google.noindexSource}. That tells Google to keep the page out of its index entirely.`
        : `${c.robotsTxt.url} blocks Googlebot from ${target.url}.`,
      whyItMatters:
        'Google’s AI Overviews (the AI-written answer above the normal results) and AI Mode are built on the ordinary Google index. If the page is not in the index, it cannot appear in either. This one instruction removes you from the largest AI answer surface there is.',
      evidence: [
        c.google.noindex
          ? { kind: 'code' as const, label: 'The instruction we found', language: 'html', value: c.google.noindexSource ?? '' }
          : { kind: 'code' as const, label: 'robots.txt', language: 'text', value: truncate(c.robotsTxt.body ?? '', 1200) },
      ],
      fix: {
        summary: c.google.noindex
          ? 'Remove the noindex instruction from the homepage.'
          : 'Remove the rule blocking Googlebot.',
        steps: c.google.noindex
          ? [
              'Find the noindex setting. In WordPress it is Settings → Reading → "Discourage search engines"; in Shopify/Wix/Squarespace it is a per-page SEO toggle. Otherwise it is the meta tag shown above.',
              'Turn it off / delete the tag.',
              'In Google Search Console, request indexing for the homepage.',
            ]
          : ['Delete the Disallow rule that applies to Googlebot, or narrow it to the specific paths you meant to hide.'],
        whoDoesIt: 'Your web developer',
        timeEstimate: '5 minutes',
      },
      impact: 5,
      effort: 1,
      basis: BASIS.google,
    });
  }

  /* --- render gap --- */
  const rg = c.renderGap;
  if (rg.available && (rg.parity < 0.6 || rg.missingFromRaw.length > 0)) {
    const severity = rg.parity < 0.25 ? 'critical' : rg.parity < 0.6 ? 'high' : 'medium';
    findings.push({
      id: 'js-only-content',
      check: 'crawlability',
      severity,
      title: 'Most of your page only exists after JavaScript runs',
      whatWeFound: `A plain request for ${target.url} — what a lightweight crawler receives — returned ${rg.rawWords.toLocaleString()} readable words. The same page loaded in a full browser had ${rg.renderedWords.toLocaleString()} words (${round(
        rg.parity * 100,
      )}% parity).${
        rg.missingFromRaw.length
          ? ` Specific things present for a browser but absent from the plain response: ${rg.missingFromRaw
              .map((m) => `${m.fact} ("${truncate(m.value, 60)}")`)
              .join('; ')}.`
          : ''
      }`,
      whyItMatters:
        'Websites built with modern frameworks often send an almost-empty page and then draw the content with JavaScript. Google runs that JavaScript. The crawlers used by ChatGPT, Claude and Perplexity are much less reliable at it — several are documented as not executing it at all. So for those engines, your page reads as nearly blank: nothing to quote, nothing to cite.',
      evidence: [
        {
          kind: 'compare',
          label: 'What each visitor sees',
          beforeLabel: `Plain request — what an AI crawler gets (${rg.rawWords.toLocaleString()} words)`,
          before: rg.rawSample,
          afterLabel: `Full browser — what a person gets (${rg.renderedWords.toLocaleString()} words)`,
          after: rg.renderedSample,
        },
        ...(rg.missingFromRaw.length
          ? [
              {
                kind: 'table' as const,
                label: 'Facts an AI crawler cannot see',
                columns: ['Type', 'Value visible only to browsers'],
                rows: rg.missingFromRaw.map((m) => [m.fact, truncate(m.value, 120)]),
              },
            ]
          : []),
      ],
      fix: {
        summary:
          'Have the server send the finished HTML rather than building it in the browser. Every mainstream framework supports this; it is a configuration change, not a rebuild.',
        steps: [
          'Ask your developer which framework the site uses, and to switch the public pages to server-side rendering or static pre-rendering.',
          'Next.js: use Server Components / static generation instead of client-only fetching. Nuxt: `ssr: true`. React SPA on its own: add pre-rendering at build time.',
          'Quick interim win: make sure the business name, what you do, your location, your prices and your contact details are in the served HTML even if the rest is drawn later.',
          'To verify: run `curl -s ' + target.url + ' | wc -w` and check the number is close to what a browser shows.',
        ],
        copyPaste: [
          {
            label: 'Check it yourself from a terminal',
            language: 'bash',
            content: `# How many words does a crawler without JavaScript actually get?\ncurl -sL "${target.url}" | tr '<' '\\n<' | grep -v '^<' | wc -w`,
          },
        ],
        whoDoesIt: 'Your web developer',
        timeEstimate: 'Half a day to a few days, depending on the framework',
      },
      impact: rg.parity < 0.25 ? 5 : 4,
      effort: 4,
      basis: BASIS.render,
    });
  }

  /* --- good news --- */
  const allRetrievalOpen =
    RETRIEVAL_BOTS.every((s) => {
      const v = byToken.get(s.token);
      return !v || (v.robots !== 'blocked' && !v.probe?.blockedAtEdge);
    }) && c.google.googlebotAllowed && !c.google.noindex;

  if (allRetrievalOpen) {
    findings.push({
      id: 'crawlers-all-allowed',
      check: 'crawlability',
      severity: 'good',
      title: 'Every AI engine is allowed to read your site',
      whatWeFound: `${c.robotsTxt.status === 200 ? 'Your robots.txt' : 'You have no robots.txt, so nothing is blocked, and'} permits all the retrieval crawlers we test, Googlebot included, and live requests as ${c.bots.filter((b) => b.probe).length} real crawler identities were all served the page normally.`,
      whyItMatters:
        'This is the part most often broken by accident, and it is the part you cannot fix with better writing. Yours is clear — so anything else in this report is about being chosen, not about being reachable.',
      evidence: [
        {
          kind: 'table',
          label: 'Retrieval crawler access',
          columns: ['Crawler', 'robots.txt', 'Live request'],
          rows: RETRIEVAL_BOTS.map((s) => {
            const v = byToken.get(s.token);
            return [
              `${s.token} (${s.operator})`,
              v?.robots === 'no-robots-file' ? 'no robots.txt' : (v?.robots ?? 'not evaluated'),
              v?.probe ? `HTTP ${v.probe.status ?? 'none'}` : 'not probed',
            ];
          }),
        },
      ],
      impact: 1,
      effort: 1,
      basis: BASIS.botSplit,
    });
  }

  return findings;
}

function retrievalAllowBlock(): string {
  const lines = [
    '# Allow AI assistants to read this site so they can cite it in answers.',
    '# These are retrieval crawlers, not model-training crawlers. A crawler obeys',
    '# only the group that names it, so these lines override any blanket block above.',
    '',
  ];
  for (const bot of RETRIEVAL_BOTS.filter((b) => b.token !== 'Google-Extended')) {
    lines.push(`User-agent: ${bot.token}`, 'Allow: /', '');
  }
  lines.push(
    '# Google-Extended controls whether the Gemini app may ground answers in your',
    '# site. It does not affect Google Search or AI Overviews.',
    'User-agent: Google-Extended',
    'Allow: /',
  );
  return lines.join('\n');
}

/* ------------------------------- visibility ------------------------------- */

function visibilityFindings(
  v: VisibilityResult,
  identity: BusinessIdentity,
  target: { url: string; domain: string },
): Finding[] {
  const findings: Finding[] = [];
  const memoryOnly = v.queries.filter((q) => q.status === 'ok' && !q.retrieved);

  /* --- answered from memory, with no search at all --- */
  if (memoryOnly.length > 0) {
    const mentionedInMemory = memoryOnly.filter((q) =>
      q.answer.toLowerCase().includes(identity.name.toLowerCase().slice(0, 12)),
    );
    findings.push({
      id: 'answered-from-memory',
      check: 'visibility',
      severity: mentionedInMemory.length > 0 ? 'high' : 'medium',
      title:
        mentionedInMemory.length > 0
          ? 'An AI engine describes your business from memory, without checking your website'
          : 'An AI engine answered about your market without looking anything up',
      whatWeFound: `On ${memoryOnly.length} of the ${v.queries.filter((q) => q.status === 'ok').length} questions we asked, the engine ran no web search at all — it answered from what the model already believed. Example: “${memoryOnly[0].query}”. ${
        mentionedInMemory.length > 0
          ? `It named ${identity.name} in ${mentionedInMemory.length} of those answers, so the model holds an impression of your business that came from nowhere you can see or edit.`
          : 'Your business was not named in any of them.'
      }`,
      whyItMatters:
        'This is a different problem from not being cited, and a worse one. When an engine cites pages, you can influence the answer by fixing those pages. When it answers from memory, the description comes from whatever was in the training data — old prices, a previous owner, a closed location, a competitor confused with you — and there is no page to correct. The only lever is being written about often and consistently enough elsewhere that the next model learns the right thing.',
      evidence: [
        {
          kind: 'quote',
          label: `Answer with no search performed: “${memoryOnly[0].query}”`,
          value: truncate(memoryOnly[0].answer, 1400) || '(no answer text returned)',
          source: `${memoryOnly[0].engine} — zero search tools executed`,
        },
        {
          kind: 'table',
          label: 'Questions the engine answered without searching',
          columns: ['Question', 'Engine', 'Named you?'],
          rows: memoryOnly.map((q) => [
            truncate(q.query, 60),
            q.engine,
            q.answer.toLowerCase().includes(identity.name.toLowerCase().slice(0, 12)) ? 'Yes' : 'No',
          ]),
        },
      ],
      fix: {
        summary:
          'You cannot edit a model’s memory. What you can do is make the correct facts about your business easy to find and consistent everywhere, so retrieval corrects the answer now and training corrects it later.',
        steps: [
          'Make sure your name, what you do, where you are and your key facts are stated identically on your own site, your Google Business Profile, and every directory listing.',
          'Where the engine has an out-of-date impression, the fix is fresh third-party coverage: local press, a trade publication, a review platform with recent reviews.',
          'Do not block the training crawlers listed in Check 2 unless you have decided you want to be absent from future models entirely.',
        ],
        whoDoesIt: 'You, today',
        timeEstimate: '2 hours, then ongoing',
      },
      impact: 3,
      effort: 3,
      basis:
        'Observed directly: the engine reported zero executed search tools for these queries. An AI answer produced without retrieval cannot be influenced by anything on the website, which makes it a structurally different problem from not being cited.',
    });
  }

  if (!v.available) return findings;
  const ok = v.queries.filter((q) => q.status === 'ok' && q.retrieved);
  if (ok.length === 0) return findings;

  const discovery = ok.filter((q) => q.tier === 'discovery');
  const brand = ok.filter((q) => q.tier === 'brand');
  const absentDiscovery = discovery.filter((q) => q.outcome === 'absent');
  const topRival = v.competitorLeaderboard.filter((c) => !classifyDomain(c.domain))[0];

  /* --- absent from the discovery questions --- */
  if (absentDiscovery.length > 0) {
    findings.push({
      id: 'absent-discovery',
      check: 'visibility',
      severity: absentDiscovery.length === discovery.length ? 'critical' : 'high',
      title:
        absentDiscovery.length === discovery.length
          ? 'When customers ask AI for a recommendation in your category, you are never in the answer'
          : 'You are missing from some of the questions that bring new customers',
      whatWeFound: `Of ${discovery.length} questions asked without your name in them, ${absentDiscovery.length} produced an answer that neither mentioned nor cited you. Example: “${absentDiscovery[0].query}” — the engine searched ${
        absentDiscovery[0].engineSearches.length
          ? absentDiscovery[0].engineSearches.map((s) => `“${s}”`).join(', ')
          : 'the web'
      } and built its answer from ${absentDiscovery[0].sources.length} sources: ${absentDiscovery[0].sources
        .slice(0, 6)
        .map((s) => s.domain)
        .join(', ')}. ${target.domain} was not among them.`,
      whyItMatters: `These are the questions that produce customers who have never heard of you. A customer asking this gets a shortlist, and you are not on it${
        topRival ? ` — ${topRival.domain} is, on ${topRival.citations} of the ${ok.length} questions we asked` : ''
      }. Note that this is separate from your Google ranking: you can be the top Google result for the same words and still be absent here, because the engine picks a handful of sources and summarises them rather than showing a list.`,
      evidence: [
        {
          kind: 'table',
          label: 'The questions asked, and whether you appeared',
          columns: ['Question a customer would ask', 'Result', 'Sources the engine used instead'],
          rows: discovery.map((q) => [
            q.query,
            OUTCOME_TEXT[q.outcome],
            q.sources
              .filter((s) => !s.isTarget)
              .slice(0, 4)
              .map((s) => s.domain)
              .join(', ') || '—',
          ]),
        },
        {
          kind: 'quote',
          label: `Verbatim answer to “${absentDiscovery[0].query}”`,
          value: truncate(absentDiscovery[0].answer, 1400),
          source: `${absentDiscovery[0].engine}, live web search, ${new Date().toISOString().slice(0, 10)}`,
        },
      ],
      fix: {
        summary:
          'Visibility on these questions is won in the sources the engine already trusts for them. The table in the next finding lists exactly which pages those are for your category.',
        steps: [
          'Work through the source-pool table below: claim, complete and get reviews on every directory and review platform the engine cited.',
          'Then fix the content problems in Check 3 — those are what make your own pages worth citing once they are found.',
          'Re-run this audit in 4-6 weeks. Directory and review changes show up fastest; content changes take longer.',
        ],
        whoDoesIt: 'You, today',
        timeEstimate: '2-3 hours for the listings, then ongoing',
      },
      impact: 5,
      effort: 3,
      basis: BASIS.visibility,
    });
  }

  /* --- where visibility is actually won: the source pool --- */
  const pool = v.competitorLeaderboard
    .map((c) => ({ ...c, classified: classifyDomain(c.domain) }))
    .filter((c) => c.classified);
  if (pool.length > 0) {
    findings.push({
      id: 'source-pool',
      check: 'visibility',
      severity: 'high',
      title: 'These are the pages AI engines actually read to answer questions about your category',
      whatWeFound: `Across ${ok.length} questions, the engine kept returning to the same non-competitor sources: ${pool
        .slice(0, 6)
        .map((p) => `${p.domain} (${p.classified!.kind}, cited on ${p.citations} question${p.citations === 1 ? '' : 's'})`)
        .join('; ')}.`,
      whyItMatters:
        'An AI answer is assembled from a handful of retrieved pages. If those pages are directories, review sites and forums rather than business websites, then being present on them is what gets you into the answer — and no amount of work on your own site substitutes for it. This is the cheapest, fastest visibility available to a small business, and it is usually free.',
      evidence: [
        {
          kind: 'table',
          label: 'Where to appear, in the order the engine trusts them',
          columns: ['Source', 'What it is', 'Times cited', 'How to get on it'],
          rows: pool
            .slice(0, 8)
            .map((p) => [p.domain, p.classified!.kind, String(p.citations), p.classified!.howToAppear]),
        },
      ],
      fix: {
        summary: 'Claim and complete a listing on each source above, starting with the most-cited.',
        steps: pool.slice(0, 5).map((p) => `${p.domain} — ${p.classified!.howToAppear}`),
        whoDoesIt: 'You, today',
        timeEstimate: '20-30 minutes per listing',
      },
      impact: 4,
      effort: 2,
      basis: BASIS.sourcePool,
    });
  }

  /* --- named but not cited --- */
  const ghosted = ok.filter((q) => q.outcome === 'mentioned_not_cited');
  if (ghosted.length > 0) {
    findings.push({
      id: 'described-by-others',
      check: 'visibility',
      severity: 'high',
      title: 'AI engines describe your business using someone else’s pages',
      whatWeFound: `On ${ghosted.length} question(s), the engine named ${identity.name} in its answer but did not use your website as a source. For “${ghosted[0].query}” it cited ${ghosted[0].sources
        .slice(0, 5)
        .map((s) => s.domain)
        .join(', ')} — ${target.domain} is not in that list.`,
      whyItMatters:
        'The engine knows you exist but is getting its facts from third parties: directories, old reviews, aggregator pages. Whatever those pages say about your prices, opening hours, services or reputation is what the customer is told — including anything out of date. You have brand recognition here and no control over the description.',
      evidence: [
        {
          kind: 'quote',
          label: `What the engine says about you (“${ghosted[0].query}”)`,
          value: truncate(ghosted[0].answer, 1200),
          source: `${ghosted[0].engine}, live web search`,
        },
        {
          kind: 'table',
          label: 'Sources it used instead of your website',
          columns: ['Question', 'Sources cited'],
          rows: ghosted.map((q) => [truncate(q.query, 70), q.sources.map((s) => s.domain).join(', ') || '—']),
        },
      ],
      fix: {
        summary:
          'Put the facts an engine needs in plain text on your own pages, so yours is the easiest page to quote — then correct the third-party pages it is using instead.',
        steps: [
          'Make sure your homepage and services pages state, in ordinary sentences, what you do, where you do it, who for, and what it costs.',
          'Open each third-party page listed above and correct anything out of date.',
          'Where a page cannot be corrected, publishing the correct fact clearly on your own site is the next best thing.',
        ],
        whoDoesIt: 'You, today',
        timeEstimate: '1-2 hours',
      },
      impact: 4,
      effort: 2,
      basis: BASIS.visibility,
    });
  }

  /* --- good news --- */
  const cited = ok.filter((q) => q.outcome === 'cited_top3' || q.outcome === 'cited');
  if (cited.length > 0) {
    findings.push({
      id: 'already-cited',
      check: 'visibility',
      severity: 'good',
      title: `You are already cited on ${cited.length} of ${ok.length} questions`,
      whatWeFound: `${target.domain} was used as a source for: ${cited
        .map((q) => `“${truncate(q.query, 60)}” (position ${Math.min(...q.sources.filter((s) => s.isTarget).map((s) => s.position))})`)
        .join('; ')}.`,
      whyItMatters:
        'Something on your site is already good enough to be quoted. The pages that won these answers are the template for the rest of the site — and worth protecting when you next redesign.',
      evidence: [
        {
          kind: 'table',
          label: 'Questions where your site was cited',
          columns: ['Question', 'Your position in the sources', 'Also cited'],
          rows: cited.map((q) => [
            truncate(q.query, 60),
            String(Math.min(...q.sources.filter((s) => s.isTarget).map((s) => s.position))),
            q.sources.filter((s) => !s.isTarget).slice(0, 3).map((s) => s.domain).join(', ') || '—',
          ]),
        },
      ],
      impact: 1,
      effort: 1,
      basis: BASIS.visibility,
    });
  }

  /* --- brand-question failure is its own emergency --- */
  const brandAbsent = brand.filter((q) => q.outcome === 'absent');
  if (brandAbsent.length === brand.length && brand.length > 0) {
    findings.push({
      id: 'brand-invisible',
      check: 'visibility',
      severity: 'critical',
      title: 'AI engines cannot answer basic questions about your own business',
      whatWeFound: `We asked ${brand.length} questions containing your business name (e.g. “${brandAbsent[0].query}”). None produced an answer that mentioned or cited you. The engine ran the searches ${
        brandAbsent[0].engineSearches.map((s) => `“${s}”`).join(', ') || '(none reported)'
      } and returned ${brandAbsent[0].sources.length} sources, none of them yours.`,
      whyItMatters:
        'A customer who has your business card, has heard your name, or saw your van, and asks an AI assistant about you, gets nothing — or worse, gets a different business with a similar name. This is the most damaging kind of invisibility because the customer was already yours.',
      evidence: [
        {
          kind: 'quote',
          label: `Answer to “${brandAbsent[0].query}”`,
          value: truncate(brandAbsent[0].answer, 1200) || '(no answer text returned)',
          source: `${brandAbsent[0].engine}, live web search`,
        },
      ],
      fix: {
        summary:
          'Make the homepage state plainly, in text, who you are and what you do — then get the basic third-party records right so there is corroboration.',
        steps: [
          'Put a sentence near the top of the homepage in the form: "[Business name] is a [what you are] in [where], providing [what] for [who]." Engines quote this pattern constantly.',
          'Claim your Google Business Profile and make sure the name, address and category match your website exactly.',
          'Get listed on the two or three directories named in the source-pool table above.',
        ],
        copyPaste: [
          {
            label: 'Homepage opening sentence — fill in the brackets',
            language: 'text',
            content: `${identity.name} is ${identity.category ? `a ${identity.category}` : 'a [what kind of business you are]'}${
              identity.location ? ` in ${identity.location}` : ' in [your town]'
            }, providing [your main service] for [your main type of customer] since [year you started].`,
            needsOwnerInput: true,
          },
        ],
        whoDoesIt: 'You, today',
        timeEstimate: '1 hour',
      },
      impact: 5,
      effort: 2,
      basis: BASIS.visibility,
    });
  }

  return findings;
}

const OUTCOME_TEXT: Record<string, string> = {
  cited_top3: 'Cited in the top 3 sources',
  cited: 'Cited, further down',
  mentioned_not_cited: 'Named, but your site was not used',
  absent: 'Absent',
  no_retrieval: 'Engine did not search — not scored',
};

/* ------------------------------- credibility ------------------------------ */

function credibilityFindings(c: CredibilityResult, identity: BusinessIdentity): Finding[] {
  const findings: Finding[] = [];
  const signal = (id: string) => c.signals.find((s) => s.id === id);

  const quotations = signal('quotations');
  if (quotations && quotations.score < 55) {
    findings.push({
      id: 'no-quotes',
      check: 'credibility',
      severity: quotations.score < 20 ? 'high' : 'medium',
      title: 'Nothing on your site is quoted from a named person',
      whatWeFound: `${quotations.math} ${
        quotations.examples[0] ? `For example, on ${quotations.examples[0].pageUrl}: ${quotations.examples[0].note}` : ''
      }`,
      whyItMatters:
        'Adding quotes from named people was the single biggest content change measured in the research on AI citation — bigger than any technical tweak. The reason is mechanical: an engine writing an answer needs something it can attribute. A sentence it can put in quote marks and credit to a person is far easier to use than a paragraph of unattributed marketing copy.',
      evidence: [
        {
          kind: 'table',
          label: 'What we found on each page',
          columns: ['Page', 'Observation'],
          rows: quotations.examples.map((e) => [e.pageUrl, `${truncate(e.snippet, 90)} — ${e.note}`]),
        },
      ],
      fix: {
        summary: 'Add two or three real quotes with a name and a role attached. Existing testimonials count, if you attribute them properly.',
        steps: [
          'Pick two recent customers and one member of staff.',
          'Get one sentence from each about something specific — not "great service", but what actually happened.',
          'Publish it with a full name and a role or location. "— Sarah M." is much weaker than "— Sarah Mitchell, homeowner in [area]".',
          'If you already have testimonials, add the missing names and roles rather than writing new ones.',
        ],
        copyPaste: [
          {
            label: 'Template — replace everything in brackets with real detail',
            language: 'html',
            content: `<blockquote>\n  <p>"[One specific sentence from the customer about what you actually did and what changed as a result]"</p>\n  <cite>[Full name], [role or location], [month year]</cite>\n</blockquote>`,
            needsOwnerInput: true,
          },
        ],
        whoDoesIt: 'You, today',
        timeEstimate: '30 minutes plus waiting for replies',
      },
      impact: 4,
      effort: 1,
      basis: BASIS.quotation,
    });
  }

  const statistics = signal('statistics');
  if (statistics && statistics.score < 55) {
    const vague = statistics.examples.filter((e) => e.note.includes('vague'));
    findings.push({
      id: 'no-numbers',
      check: 'credibility',
      severity: statistics.score < 25 ? 'high' : 'medium',
      title: 'Your site makes claims with no numbers in them',
      whatWeFound: `${statistics.math}${
        vague.length ? ` The clearest examples are on ${uniq(vague.map((v) => v.pageUrl)).join(', ')}.` : ''
      }`,
      whyItMatters:
        'Phrases like "many satisfied customers" or "years of experience" cannot be quoted usefully, because they say nothing checkable. "Over 400 installations since 2011" can — and in the research, swapping vague quantity words for concrete figures was one of the two largest gains in how often a source got cited. You do not need new achievements for this; you need to state the ones you already have as numbers.',
      evidence: [
        {
          kind: 'table',
          label: 'Sentences that need a number',
          columns: ['Page', 'What your site says now', 'Problem'],
          rows: statistics.examples.slice(0, 6).map((e) => [e.pageUrl, truncate(e.snippet, 110), e.note]),
        },
      ],
      fix: {
        summary: 'Replace each vague quantity with a real figure you can stand behind.',
        steps: [
          'Go through the sentences above and write the actual number next to each: how many customers, how many years, how many jobs, what percentage, what price.',
          'If you do not know a number, pick the one you can find out in ten minutes and use that.',
          'Never guess or round up flatteringly — an AI engine repeating a made-up number in front of a customer is worse than saying nothing.',
        ],
        copyPaste: vague.slice(0, 3).map((v) => ({
          label: `Rewrite this line from ${v.pageUrl}`,
          language: 'text',
          content: `BEFORE: ${truncate(v.snippet, 200)}\n\nAFTER:  [same sentence, with the vague quantity replaced by your real figure — e.g. "over 400" instead of "many", "since 2011" instead of "years of experience"]`,
          needsOwnerInput: true,
        })),
        whoDoesIt: 'You, today',
        timeEstimate: '45 minutes',
      },
      impact: 4,
      effort: 2,
      basis: BASIS.statistics,
    });
  }

  const citations = signal('citations');
  if (citations && citations.score < 50) {
    findings.push({
      id: 'no-outbound-citations',
      check: 'credibility',
      severity: 'medium',
      title: 'Your site never points at any evidence outside itself',
      whatWeFound: citations.math,
      whyItMatters:
        'A page that links to a regulator, a standards body, a study or a news article is easier for an engine to trust, because the claim can be checked. The research found this mattered most for sites that are not already the top result — which is most small businesses. It also costs nothing: you are citing sources you already rely on.',
      evidence: [
        {
          kind: 'table',
          label: 'Outbound links found',
          columns: ['Page', 'Link', 'Note'],
          rows: citations.examples.map((e) => [e.pageUrl, truncate(e.snippet, 90), e.note]),
        },
      ],
      fix: {
        summary: 'Link two or three factual claims to the outside source they come from.',
        steps: [
          'Find claims on your site that rest on an external fact: a regulation, a standard, an accreditation, an industry figure.',
          'Link the claim to the actual source page — the regulator, the awarding body, the study.',
          'Prefer official (.gov, .org, standards bodies) and reputable press sources over blogs.',
        ],
        copyPaste: [
          {
            label: 'Pattern to follow',
            language: 'html',
            content: `<p>\n  [Your claim], in line with\n  <a href="[URL of the regulation, standard or study]">[name of the body or publication]</a>.\n</p>`,
            needsOwnerInput: true,
          },
        ],
        whoDoesIt: 'You, today',
        timeEstimate: '30 minutes',
      },
      impact: 3,
      effort: 1,
      basis: BASIS.citations,
    });
  }

  const readability = signal('readability');
  if (readability && readability.score < 50) {
    findings.push({
      id: 'hard-to-read',
      check: 'credibility',
      severity: 'low',
      title: 'The writing is harder to read than it needs to be',
      whatWeFound: readability.math,
      whyItMatters:
        'Long sentences and long words make a page more work for an engine to summarise accurately, and the research found harder-to-read sources were picked less often. This is the lowest-value item in this report — do it after everything else.',
      evidence: readability.examples.map((e) => ({
        kind: 'quote' as const,
        label: `Hardest paragraph (${e.pageUrl})`,
        value: e.snippet,
        source: e.note,
      })),
      fix: {
        summary: 'Split the longest sentences in two and cut the jargon.',
        steps: [
          'Aim for one idea per sentence and under 20 words where you can.',
          'Replace industry words with the words a customer would use.',
        ],
        whoDoesIt: 'You, today',
        timeEstimate: '1 hour',
      },
      impact: 2,
      effort: 2,
      basis: BASIS.readability,
    });
  }

  /* --- commodity content --- */
  const cv = c.commodityVerdict;
  if (cv.available && cv.specificityScore < 55) {
    findings.push({
      id: 'commodity-content',
      check: 'credibility',
      severity: cv.specificityScore < 30 ? 'high' : 'medium',
      title: 'Your website could be any competitor’s website',
      whatWeFound: `${cv.reasoning} We scored the copy ${cv.specificityScore}/100 for how much of it only you could have written.${
        cv.genericClaims.length
          ? ` Lines any competitor could also claim, quoted from your own pages: ${cv.genericClaims.map((q) => `“${truncate(q, 90)}”`).join('; ')}.`
          : ''
      }`,
      whyItMatters:
        'Google states directly that unique, first-hand content is the strongest thing a site owner can do to appear in AI features — more than any technical change. The reason is that an engine choosing between five interchangeable pages has no reason to pick yours. Something only you know — your own process, your own results, your own numbers, the specific problem you keep seeing — is the only durable advantage here.',
      evidence: [
        ...(cv.genericClaims.length
          ? [
              {
                kind: 'table' as const,
                label: 'Interchangeable lines, quoted from your site',
                columns: ['Line on your site', 'Problem'],
                rows: cv.genericClaims.map((q) => [truncate(q, 140), 'Any competitor could write this word for word']),
              },
            ]
          : []),
        ...(cv.firstHandClaims.length
          ? [
              {
                kind: 'table' as const,
                label: 'Lines that are genuinely yours — do more of this',
                columns: ['Line on your site', 'Why it works'],
                rows: cv.firstHandClaims.map((q) => [truncate(q, 140), 'Specific to you; an engine can attribute it']),
              },
            ]
          : []),
      ],
      fix: {
        summary: 'Publish one page of something only you could write. Not a rewrite — new first-hand material.',
        steps: [
          'Pick the question customers ask you most often that you have never written down.',
          'Answer it the way you would on the phone, with the specifics: what you actually do, what it actually costs, what usually goes wrong, what you tell people to do instead.',
          'Include your own numbers: how many of these you handle a year, how long it takes, typical price range.',
          'One page like this is worth more than a rewrite of every existing page.',
        ],
        copyPaste: [
          {
            label: 'Outline to fill in',
            language: 'markdown',
            content: `# [The exact question customers ask you most]\n\n**Short answer:** [one or two sentences]\n\n## What actually happens\n[Your real process, step by step, with how long each part takes]\n\n## What it costs\n[Real range, and what moves it up or down]\n\n## What usually goes wrong\n[The mistake you see most — this is the part no competitor will copy]\n\n## How we know\nWe have handled [your real number] of these ${identity.location ? `in ${identity.location} ` : ''}since [year].\n\n> "[A real customer sentence about this specific problem]"\n> — [Full name], [role or location]`,
            needsOwnerInput: true,
          },
        ],
        whoDoesIt: 'You, today',
        timeEstimate: '2 hours to write, and worth more than the rest of this list combined',
      },
      impact: 5,
      effort: 3,
      basis: BASIS.commodity,
    });
  }

  /* --- stuffing --- */
  if (c.stuffing.detected) {
    findings.push({
      id: 'keyword-stuffing',
      check: 'credibility',
      severity: 'medium',
      title: 'The same phrase is repeated far more often than natural writing would',
      whatWeFound: `${c.stuffing.phrases
        .map((p) => `"${p.phrase}" appears ${p.count} times (${p.per1000Words} per 1,000 words)`)
        .join('; ')}. This cost ${c.stuffing.penalty} points.`,
      whyItMatters:
        'Repeating a target phrase was a standard SEO tactic for years. The research tested it specifically against AI engines and found it flat to negative — on one engine, pages that did it performed worse than pages that changed nothing. So this is effort actively working against you, and it reads badly to customers too.',
      evidence: [
        {
          kind: 'table',
          label: 'Over-repeated phrases',
          columns: ['Phrase', 'Times used', 'Per 1,000 words'],
          rows: c.stuffing.phrases.map((p) => [p.phrase, String(p.count), String(p.per1000Words)]),
        },
      ],
      fix: {
        summary: 'Say it once, properly, then use normal language for the rest.',
        steps: [
          'Keep the phrase where it genuinely belongs: the page title, one heading, the opening sentence.',
          'Everywhere else, write the sentence the way you would say it out loud.',
        ],
        whoDoesIt: 'You, today',
        timeEstimate: '30 minutes',
      },
      impact: 2,
      effort: 1,
      basis: BASIS.stuffing,
    });
  }

  /* --- the rewrites --- */
  if (c.rewrites.length > 0) {
    findings.push({
      id: 'paragraph-rewrites',
      check: 'credibility',
      severity: 'medium',
      title: `${c.rewrites.length} of your paragraphs, rewritten and ready to paste`,
      whatWeFound: `We took the ${c.rewrites.length} weakest paragraphs on your site — the ones combining vague claims, no figures and no attribution — and rewrote them applying the techniques measured to increase AI citations. Anything in [square brackets] is a real number or name only you can supply.`,
      whyItMatters:
        'These are the specific paragraphs an engine would have to work with today. Replacing them is a copy-paste job, and it applies the three highest-effect techniques from the research at once — which the study found compounds rather than just adding up.',
      evidence: c.rewrites.map((r) => ({
        kind: 'compare' as const,
        label: `${r.pageUrl} — ${r.issues.join(', ')}`,
        beforeLabel: 'Currently on your site',
        before: r.original,
        afterLabel: r.technique || 'Rewritten',
        after: r.rewrite,
      })),
      fix: {
        summary: 'Fill in the bracketed placeholders with your real figures, then paste each one over the original.',
        steps: [
          'Read each rewrite and fill in every [bracketed placeholder] with a real number or name.',
          'If you cannot supply a real figure for one, delete that sentence rather than approximating it.',
          'Paste over the original paragraph.',
        ],
        copyPaste: c.rewrites.map((r) => ({
          label: `Replacement paragraph for ${r.pageUrl}`,
          language: 'text',
          content: r.rewrite,
          needsOwnerInput: r.needsOwnerInput,
        })),
        whoDoesIt: 'You, today',
        timeEstimate: '20 minutes once you have the numbers',
      },
      impact: 3,
      effort: 1,
      basis: `${BASIS.statistics} ${BASIS.quotation}`,
    });
  }

  return findings;
}

/* ------------------------------ prioritisation ---------------------------- */

/**
 * Whole sentences up to roughly `max` characters. The 60-second summary is the
 * most-read part of the report, and a hard character cut left it ending on
 * "Requests identifyin…" — which reads as a bug, not a summary.
 */
function firstSentences(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const sentences = clean.split(/(?<=[.!?])\s+/);
  let out = '';
  for (const sentence of sentences) {
    if (out && (out + ' ' + sentence).length > max) break;
    out = out ? `${out} ${sentence}` : sentence;
  }
  // A single opening sentence longer than the budget: fall back to a word cut.
  if (!out) out = clean.slice(0, max).replace(/\s+\S*$/, '');
  return out.length < clean.length ? `${out.replace(/[.\s]+$/, '')}.` : out;
}

/** "specialty coffee roaster" -> "a specialty coffee roaster"; "plumbing services" -> "plumbing services". */
function categoryPhrase(category: string): string {
  if (!category) return 'a recommendation';
  return /(?<!s)s$/i.test(category.trim()) ? category : `a ${category}`;
}

const SEVERITY_ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, good: 4 };

/**
 * Ordered by impact ÷ effort — most gain per hour of work — but banded by
 * severity first.
 *
 * Pure ratio ordering is what the brief asks for literally, and on the first real
 * run it put "stop repeating a phrase" (impact 2, effort 1, ratio 2.0) above
 * "most of your page is invisible to AI crawlers" (impact 5, effort 4, ratio
 * 1.25). That is bad advice: the trivial win is genuinely cheaper per unit of
 * effort, and genuinely the wrong thing to do first. A blocker that makes every
 * other fix pointless has to come first even when it costs more.
 *
 * So: critical items, ranked by ratio. Then high, then the rest. The ratio is
 * still printed for every row so the ordering can be argued with.
 *
 * `good` findings are excluded — they are things to protect, not tasks.
 */
export function prioritise(findings: Finding[]): AuditReport['priorities'] {
  const band = (f: Finding) => (f.severity === 'critical' ? 0 : f.severity === 'high' ? 1 : 2);

  return findings
    .filter((f) => f.severity !== 'good' && f.fix)
    .map((f) => ({ finding: f, ratio: round(f.impact / f.effort, 2), rank: 0 }))
    .sort((a, b) => {
      if (band(a.finding) !== band(b.finding)) return band(a.finding) - band(b.finding);
      if (b.ratio !== a.ratio) return b.ratio - a.ratio;
      if (b.finding.impact !== a.finding.impact) return b.finding.impact - a.finding.impact;
      return SEVERITY_ORDER[a.finding.severity] - SEVERITY_ORDER[b.finding.severity];
    })
    .map((p, i) => ({ ...p, rank: i + 1 }));
}

/* --------------------------------- headline ------------------------------- */

/**
 * The 60-second summary. Written from the findings rather than by a model, so it
 * can never describe something the audit did not observe.
 */
export function buildHeadline(args: {
  identity: BusinessIdentity;
  visibility: VisibilityResult;
  crawlability: CrawlabilityResult;
  credibility: CredibilityResult;
  findings: Finding[];
  overall: number;
}): AuditReport['headline'] {
  const { identity, visibility, findings, overall } = args;
  const critical = findings.filter((f) => f.severity === 'critical');
  const bullets: string[] = [];

  const discovery = visibility.queries.filter((q) => q.status === 'ok' && q.retrieved && q.tier === 'discovery');
  const absent = discovery.filter((q) => q.outcome === 'absent');
  const rival = visibility.competitorLeaderboard.filter((c) => !classifyDomain(c.domain))[0];

  let verdict: string;
  if (!visibility.available) {
    verdict = `We could not run the live AI visibility test on this run, so this report covers what is technically stopping AI engines from reading ${identity.name} and what would make them cite it.`;
  } else if (absent.length === discovery.length && discovery.length > 0) {
    verdict = `When a customer asks an AI assistant for ${categoryPhrase(identity.category)}${
      identity.location ? ` in ${identity.location}` : ''
    }, ${identity.name} is not in the answer${rival ? ` — ${rival.domain} is` : ''}.`;
  } else if (absent.length > 0) {
    verdict = `${identity.name} appears in some AI answers and is missing from ${absent.length} of the ${discovery.length} questions that bring new customers.`;
  } else {
    verdict = `${identity.name} is being cited by AI engines on the questions we tested — the work now is holding that position and closing the gaps below.`;
  }

  if (visibility.available && discovery.length > 0) {
    const scored = visibility.queries.filter((q) => q.status === 'ok' && q.retrieved).length;
    bullets.push(
      `Across ${scored} live AI answers where the engine searched the web, your website was used as a source on ${visibility.targetCitations} of them.`,
    );
  }
  if (rival) {
    bullets.push(
      `${rival.domain} was cited on ${rival.citations} of the questions we asked — including ones where you were absent entirely.`,
    );
  }
  for (const f of critical.slice(0, 2)) {
    bullets.push(`${f.title}. ${firstSentences(f.whatWeFound, 200)}`);
  }
  const topFix = prioritise(findings)[0];
  if (topFix) {
    bullets.push(
      `Start here: ${topFix.finding.fix?.summary ?? topFix.finding.title} (${topFix.finding.fix?.timeEstimate ?? 'quick'}, ${topFix.finding.fix?.whoDoesIt ?? 'you'}).`,
    );
  }
  bullets.push(
    `Overall AI visibility score ${overall}/100. Every number in this report shows the arithmetic behind it, and every finding names the page it came from.`,
  );

  return { verdict, bullets: bullets.slice(0, 6) };
}
