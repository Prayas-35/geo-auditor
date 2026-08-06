# GEO Auditor — Project Plan

This document is the single source of truth for building this project. It contains all research
findings, architecture decisions, provider-specific implementation notes, scoring formulas, and a
build order. No additional research should be needed — if something is ambiguous, an assumption is
stated explicitly below; follow it and note it in the final README's "Assumptions" section.

---

## 1. What we are building

A tool that takes a business website URL and produces an **AI Search Visibility Audit** — a report
telling the business owner:

1. Whether they currently show up when people ask AI engines (ChatGPT, Perplexity, Gemini, Google AI
   Overviews) about their business or category — with evidence.
2. What is technically broken that prevents AI engines from finding/reading their site.
3. What content weaknesses make them unconvincing to cite even when they are found.
4. A prioritized, copy-pasteable fix list, ordered by impact ÷ effort.

We are deliberately **not** building a generic SEO tool. Every check below exists because of a
specific, cited piece of research or an official vendor statement — not because it's an easy metric
to compute. That reasoning is documented per-check so it can be dropped straight into the final
README's "why each check exists" section.

---

## 2. Research foundation (already done — do not re-research)

Two sources anchor every decision in this plan. Read this section once; it replaces the "go
research GEO" step in the original brief.

### 2.1 Google's official position (Google Search Central, "Optimizing your website for generative
AI features on Google Search")

Key facts that change what we check:

- **Google AI Overviews / AI Mode are not a separate system.** They pull from the same Search index
  via Googlebot, using RAG + query fan-out on top of normal ranking. If a page is indexed and
  meets standard Search Essentials, it is eligible — there is no separate "AI crawler" to satisfy
  for Google specifically.
- **llms.txt is explicitly NOT used by Google.** Direct quote: *"you don't need to create new
  machine readable files, AI text files, markup, or Markdown to appear in Google Search... Google
  Search ignores them."* → We do not score this. If we check for it at all, it is a footnote, not a
  scored item.
- **Structured data (schema.org) is not required** for AI features, though it still helps with rich
  results generally. → Minor/optional check only, not core.
- **"Chunking" content and rewriting purely for AI are explicitly called out as myths.** Google
  states their systems understand full pages and synonyms; there's no ideal page length. → We must
  not tell business owners to "chunk into robotic Q&A blocks." Content fixes should be framed as
  "say something only you could say, organize it for a human reader" — not "restructure for
  robots."
- **Non-commodity, unique-point-of-view content** is called out as the single highest-leverage thing
  a site owner can do, more than any technical trick.
- **JS content can be processed by Google if not blocked**, but is explicitly flagged as riskier and
  more complex than plain HTML.
- Google has its own **Generative AI performance report** inside Search Console — but it requires
  the owner's own login, so our tool cannot access it. We note this as a manual follow-up step in
  the report rather than silently ignoring it.

### 2.2 Aggarwal et al., "GEO: Generative Engine Optimization" (KDD 2024, arXiv:2311.09735)

This is a controlled experiment (10,000 queries, GPT-3.5-based generative engine + real-world
validation on Perplexity.ai) measuring which content changes actually increase a source's visibility
(citation share and quality) inside AI-generated answers. This is the empirical backbone for our
content-quality check. Findings, in order of effect size:

| Method | Effect on visibility | Notes |
|---|---|---|
| **Quotation Addition** (adding credible quotes) | +~25–40% | Best or near-best across both test engines |
| **Statistics Addition** (concrete numbers vs vague quantity words) | +~24–37% | Especially strong for Law/Government, Opinion domains |
| **Cite Sources** (adding citations to claims) | +~22–30% | Best for factual questions; huge gain for low-ranked sites (+115% at rank 5) |
| **Fluency Optimization** (better writing quality) | +~15–30% | Presentation matters, not just facts |
| **Easy-to-Understand** (simpler language) | +~10–20% | |
| **Authoritative tone** | mixed, domain-dependent (helps debate/history, not universal) | |
| **Technical Terms** | modest | |
| **Keyword Stuffing** (classic SEO) | **flat to negative** (worse than doing nothing on Perplexity) | Confirmed anti-pattern — do not recommend, actively flag if present |
| **Unique Words (novelty for its own sake)** | flat | |

Other findings worth keeping in the back pocket:

- Effectiveness is **domain-dependent** (e.g., statistics help Law/Gov most, quotations help
  History/Society most, citations help Facts/Law most) — useful if you want a stretch feature that
  adjusts weighting by detected page topic, but not required for v1.
- **Combining methods compounds** — Fluency + Statistics together beat either alone.
- **Lower-ranked/small-business sites benefit disproportionately** from these changes — directly
  relevant messaging for your target users (small businesses who don't rank #1 already).
- Paper's own limitation: tested on GPT-3.5-era engines circa 2023–24 and Perplexity.ai specifically.
  It's a strong prior, not a guarantee for how every current production engine behaves. State this
  caveat explicitly in the final README.

### 2.3 The synthesis (what to tell the coder, in one paragraph)

Google's own docs describe *retrieval* (can you even be found and read) and explicitly reject
several popular "AI SEO" gimmicks. Aggarwal et al. describes *citation-worthiness* (once found, what
makes an engine choose to quote you over a competitor). These are two different, complementary
layers, and the tool's three checks map directly onto them: **can you be found → can you be read →
are you convincing enough to be cited.**

---

## 3. The three checks (final, locked)

### Check 1 — AI Visibility Test (ground truth)

**What it does:** Run realistic, business-relevant prompts against a live AI engine and record
whether/how the business appears, and what shows up instead.

**Why it's first / most important:** Every other check is a hypothesis about *why* a business isn't
visible. This check is the actual observation. It should anchor the top-line score.

**Implementation:**
- Generate 5–8 realistic queries per business, e.g.:
  - `"best [category] in [city]"`
  - `"[business name]"`
  - `"[business name] vs [likely competitor]"`
  - `"what does [business name] do"` / `"[business] pricing"`
  - A category question with no brand name at all (tests discovery, not just lookup)
- Run each query through Gemini with Google Search grounding enabled (see §4.1).
- Parse the grounding metadata Gemini returns: which URLs were cited, in what order, and whether the
  target business's domain appears among them.
- Also run the **same query list manually** through ChatGPT, Perplexity, and Claude's own web/app
  interfaces (not API) for the 3 businesses you'll submit — record results by hand into a structured
  note (screenshot or copy-pasted text is fine). Label this clearly as a manual verification pass in
  the README — this is honest, not a mock.
- Score component: presence (cited at all?) × prominence (position, if determinable) across the
  query set. Show the actual queries and actual (non-)results as evidence in the report — never a
  single number without the underlying transcript.

### Check 2 — Crawlability (technical gate)

**What it does:** Determines whether AI crawlers can technically access and parse the site at all,
split explicitly by engine family because the rules differ.

**Why:** Most businesses have only ever checked "am I blocked from Googlebot" (they aren't, usually
— Google indexing is table stakes for any live business). They have never checked whether they
accidentally block `GPTBot`, `ClaudeBot`, or `PerplexityBot`, or whether their content only exists
behind client-side JS rendering that lighter-weight, non-Google crawlers are less likely to execute.

**Implementation, in two explicit sub-sections in the report:**

*For Google (AI Overviews / AI Mode):*
- Confirm the page is not blocked by `robots.txt` for `Googlebot`.
- Confirm basic Search Essentials are met (page returns 200, has a title/meta description, is not
  `noindex`).
- Note: full indexing status truly requires the owner's own Search Console — flag this as a
  self-serve follow-up, don't fake a result for it.

*For non-Google engines (ChatGPT, Perplexity, Claude, and any other LLM crawler):*
- Fetch `robots.txt` and check for explicit `Disallow` rules against known bot user-agents:
  `GPTBot`, `ChatGPT-User`, `ClaudeBot`, `anthropic-ai`, `PerplexityBot`, `Google-Extended` (this
  last one controls Gemini/Bard training use specifically, distinct from Googlebot).
- Fetch the page two ways and diff them:
  1. Raw HTTP fetch (what a simple crawler without a JS engine sees)
  2. Rendered fetch via headless browser (Playwright), i.e. what a full browser sees
  - If key content (business name, what they do, pricing, contact info) is present in the rendered
    version but **absent or near-empty** in the raw HTML, flag this as a crawlability risk — because
    GPTBot/ClaudeBot/PerplexityBot are known to be less capable at executing JS than Googlebot.
  - Check for presence of an `llms.txt` — include it in the report only as a low-priority,
    "unconfirmed convention, doesn't hurt to add" footnote, per Google's explicit statement that
    Google itself ignores it. Do not weight it into the score.
- Score component: binary/graded pass-fail per bot family, shown as a small table (bot name → 
  blocked / allowed / content-hidden-behind-JS).

### Check 3 — Evidence & Credibility Score (content quality, backed by Aggarwal et al.)

**What it does:** Scores the actual page content against the methods the KDD paper measured as
actually increasing citation likelihood, and flags the one method proven not to work.

**Why:** This is the check most tools will skip or replace with generic "readability" advice. Tying
it to a peer-reviewed, numbers-backed study is the single strongest thing in the "research" section
of the grading rubric.

**Implementation — split into cheap deterministic signals and a small number of LLM judgment calls:**

*Deterministic (no LLM call, run first, cheap):*
- **Statistics density:** regex for numeric patterns (`\d+%`, `\$\d[\d,\.]*`, `\d+x`, year-over-year
  style numbers) appearing near assertive claims. Low density → flag as "vague quantity language
  ('many', 'a lot of', 'significant') instead of a number."
- **Quotation presence:** quote-mark patterns + nearby attribution cues (`"..." — `, `according to`,
  `said`). Flag unattributed or absent quotes.
- **Citation/outbound-link presence:** count of outbound links to third-party domains, especially
  ones that look like credible external sources (news domains, `.gov`, `.edu`, industry publications)
  as opposed to only internal links.
- **Readability:** Flesch-Kincaid or similar standard formula (use an existing library — do not
  hand-roll).
- **Keyword stuffing detector:** exact-phrase repetition frequency; unnaturally high repetition of a
  target phrase gets flagged explicitly as "this used to help Google SEO — it does not help AI
  citation, and can read as spammy to both engines and readers," citing the paper's finding that
  this method performed flat-to-negative.

*LLM-assisted (Groq call, cheap, no search needed — see §4.2):*
- For paragraphs that score low on the deterministic pass, ask the model two things:
  1. "Does this paragraph make a claim that could be backed by a specific statistic instead of a
     vague quantity word? If so, what's a plausible way to phrase it more concretely (do not invent
     a fake number — flag where the business would need to supply their own real number)."
  2. "Is this content generic enough that a competitor's site could say the same thing, or does it
     contain something specific/first-hand only this business could say?" — this operationalizes
     Google's "non-commodity content" guidance directly.
- Use the same model to generate the **copy-pasteable rewritten version** side-by-side with the
  original for the report's "what to fix" section, applying whichever of Quotation
  Addition / Statistics Addition / Cite Sources is most relevant to that specific paragraph. Never
  fabricate a specific statistic or quote — instruct the model explicitly to either use a
  verifiable fact already present elsewhere on the site, or leave a clearly marked placeholder like
  `[insert your actual customer count / review score / founding year here]`.

**Score component:** weighted combination — Quotation, Statistics, and Citations weighted highest
(matches the paper's top-3 findings), Fluency/Readability weighted medium, Keyword Stuffing as a
penalty/anti-signal rather than a positive score.

---

## 4. Provider setup — exact differences between Gemini, Groq, and Anthropic/OpenAI

This section exists so the coder does not have to re-derive which provider to use for which task,
or guess at API shapes.

### 4.0 Why not just use Anthropic or OpenAI for everything

Not wrong to use them, just not free. New accounts get small one-time trial credits (a few dollars)
that expire — for this task's actual token volume that's probably enough, but there's no ongoing
free tier and it requires a card on file for anything beyond the trial. If budget/card-on-file is a
non-issue, Anthropic (Claude) or OpenAI can directly replace Groq in §4.2 with no logic changes
beyond swapping the API call — the tasks in that section are plain text-in/text-out, not
provider-specific. The reasoning below assumes the free-tier-only constraint; if that constraint is
lifted, skip straight to using Claude/GPT for everything and simplify by dropping Groq entirely.

### 4.1 Gemini — used for Check 1 (AI Visibility Test), automated portion

**Why Gemini specifically:** It is the only major model with a genuinely free API tier (Google AI
Studio) that also supports **live Google Search grounding** — meaning it actually searches the web
and returns which sources it drew from, rather than answering from frozen training data. That
grounding metadata (list of cited URLs) is the actual evidence this check needs. Groq's hosted
open-weight models have no built-in browsing/grounding, so they cannot produce this evidence without
extra plumbing (see note below).

**What to set up:**
- Get a free API key from Google AI Studio (no billing card required for the free tier; there are
  daily rate limits — budget your query count around them, 5–8 queries × 3 test businesses is well
  within range).
- Use the Gemini API's grounding/search tool parameter (check current Gemini API docs for the exact
  tool name/schema at implementation time, since this has changed across Gemini versions — the
  concept is stable: a `google_search` grounding tool you attach to the generation request).
- For each query, capture from the response:
  - The generated answer text
  - The grounding metadata: list of source URLs/domains actually used, and if available, which
    specific sentences map to which source
- Parse whether the target business's domain appears anywhere in that source list. If yes, note
  position/prominence. If no, capture what *did* get cited instead — that's valuable for the report
  ("your competitor X showed up instead of you for this exact question").

**What NOT to do:** don't ask Gemini a question and treat its raw text answer as ground truth
without checking the grounding metadata — an ungrounded answer is just recalled training data, which
is a different and weaker signal than what a live AI-search user actually sees.

### 4.2 Groq — used for Check 3's LLM-assisted steps, and any other pure text-in/text-out synthesis

**Why Groq:** Free, fast, no card required, and this check doesn't need search/grounding at all —
just a competent instruction-following model rewriting and evaluating text it's already been given.
Any capable hosted open-weight model (Llama 3.3 70B or similar available on Groq at implementation
time) is sufficient.

**What to set up:**
- Free Groq API key from console.groq.com.
- Use it for:
  - The two Check-3 judgment prompts (statistic-opportunity detection, non-commodity-content
    detection)
  - Generating the copy-pasteable rewritten paragraphs
  - Any other plain synthesis text needed in the report (e.g., turning jargon into a
    business-owner-friendly explanation)
- Keep prompts short and single-purpose — one call per judgment, not one giant multi-task prompt, so
  failures are easy to isolate and outputs stay parseable (ask for structured JSON output where you
  need to programmatically use the result, plain text where it's going straight into the report).

**What NOT to use Groq for:** the visibility test (Check 1) — it has no live search grounding, so
running Check 1's queries through it would just be testing recalled training data, not real AI
search behavior, and would misrepresent the evidence in the report.

### 4.3 If you do have Anthropic/OpenAI access (optional upgrade path)

- Claude or GPT-4-class models could **replace Groq** in §4.2 directly — same prompts, same
  expected output shape, just swap the API call. No architecture change needed.
- For Check 1, note that neither Anthropic's nor OpenAI's base chat API includes live web
  browsing/grounding by default the way Gemini's grounding tool does (this can change — check
  current docs at implementation time for whether a web-search tool is available on the API you're
  using, since both companies have been adding this). If a web-search-capable tool is available on
  whichever provider you're paying for, it's a legitimate and arguably even more valuable addition
  to Check 1, since it lets you compare visibility across three real engines automatically instead
  of two-automated-plus-manual. Document in the README whichever combination you actually used and
  why.
- Perplexity also has its own API with native search/citations built in — if accessible, it would be
  the most "native" fit for Check 1 of all providers, since Perplexity's product *is* a generative
  engine. Worth using if you have access; not required.

---

## 5. Stack

- **Next.js** (App Router) — single flow: URL in → report out. You already know this stack, no
  reason to deviate.
- **Node/TS API routes** for: `robots.txt` fetch/parse, raw HTML fetch, Playwright rendered fetch
  (single page per check, don't crawl the whole site), Gemini grounded calls, Groq calls.
- **Playwright** — only for the raw-vs-rendered HTML diff in Check 2. Keep it to one page load per
  business, not a full crawl.
- **No database.** Each audit is a single run; persist results to a JSON file or in-memory per
  request if you need to pass data between steps, output straight to the report page. This matches
  the task's explicit "skip a database unless you actually need one."
- **Report output:** a rendered Next.js page is sufficient; PDF export via a lightweight
  HTML-to-PDF step is a nice-to-have, not required.

---

## 6. Report structure (this is 25% of the grade — build this with real care)

1. **Top-line score**, immediately expandable into the three sub-scores (Visibility / Crawlability /
   Evidence & Credibility) with the weighting shown, not hidden.
2. **Check 1 section:** the actual queries run, actual Gemini answers + cited sources, actual manual
   spot-check notes from ChatGPT/Perplexity/Claude, clearly labeled which is automated vs manual.
3. **Check 2 section:** split Google vs non-Google as described in §3, a small bot-by-bot table,
   raw-vs-rendered HTML diff evidence where relevant.
4. **Check 3 section:** per flagged paragraph — the original text, what's missing (no stat / no
   citation / no attribution / stuffing detected), and the copy-pasteable rewritten version.
5. **Prioritized fix list**, ordered by impact × effort, in plain business-owner language, jargon
   explained inline the first time it's used.
6. **Footnotes:** llms.txt status (informational only, not scored), a reminder to check their own
   Google Search Console Generative AI performance report (can't be accessed by this tool), and the
   paper-limitations caveat from §2.2.

---

## 7. Build order (targeting 8–12 focused hours)

1. Scaffold Next.js app, single input → single report page route.
2. Build Check 2 first (fully deterministic, no external AI calls, fastest to get working and
   testable): robots.txt parser, raw fetch, Playwright rendered fetch, diff logic.
3. Build Check 3's deterministic half (regex/readability signals) — still no AI calls needed yet,
   gets the scoring skeleton in place.
4. Wire up Groq for Check 3's two judgment calls + rewrite generation.
5. Wire up Gemini + grounding for Check 1's automated queries.
6. Build the report UI, wiring all three checks into the single/sub-score structure from §6.
7. Run manual spot-checks (ChatGPT/Perplexity/Claude UIs) for your 3 chosen real businesses, fold
   those notes into the Check 1 section by hand.
8. Run the full tool end-to-end against the 3 real businesses, save the three real output reports as
   deliverables.
9. Write the final README (how to run, what was cut and why, what's real vs mocked — nothing here
   should be mocked/fake, everything is either live-computed or an honest manual note — what you'd
   build next with another week).
10. Record the 3–5 min Loom walking through one full report and your reasoning, not just a feature
    tour.

---

## 8. Explicit non-goals (per the original brief, restated so nobody re-adds scope)

- No auth, signup, billing, accounts.
- No database beyond simple file/in-memory state for a single run.
- No deployment requirement — local run + demo video is fine.
- No tests/CI/Docker requirement.
- No mobile responsiveness requirement.
- Do not attempt to handle arbitrary websites robustly — target correctness on 3–5 real businesses,
  not universal coverage.
- Do not implement generic technical SEO checks (page speed, meta tag completeness, backlink counts)
  as scored items — they're Google-ranking factors, not GEO-specific, and including them dilutes the
  "went deep not wide" signal the grader is explicitly looking for.
- Do not score or heavily weight llms.txt or schema.org structured data — both are explicitly
  downgraded by Google's own guidance (§2.1).

---

## 9. README checklist for the final submission (separate from this planning doc)

The actual submission README (not this file) must cover, per the original task brief:

- [ ] How to run it, under 5 minutes, including where to put the free Gemini/Groq API keys
- [ ] What was built vs cut, and why, referencing the reasoning in §2–3 above
- [ ] What's real vs mocked — should be "everything is real," but state explicitly if anything had to
      be stubbed (e.g., if a manual spot-check couldn't be done for a given business, say so plainly)
- [ ] What you'd build next with another week (candidates: domain-adaptive weighting per the paper's
      Table 3 findings, native Perplexity/OpenAI API integration if budget allows, automated Search
      Console OAuth pull for the Generative AI performance report)
- [ ] The two research sources cited in full (Google Search Central guide, Aggarwal et al. KDD 2024)