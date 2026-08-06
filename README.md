# GEO Auditor

Built by Prayas Pal for the Phaze AI take-home.

**Does an AI engine cite this business, can it read the site at all, and why would it quote them over a competitor?**

A business can be the number one result on Google and be completely absent from
the answer ChatGPT, Claude, Perplexity or Google's AI Overviews gives to the same
question. Those engines don't show a list of ten links — they retrieve a handful of
pages and write one answer. You are either in that handful or you are not in the
conversation.

This tool takes a URL and produces an audit that shows which, with the evidence
attached and the fixes ordered by how much they gain per hour of work.

---

## Contents

- [Run it](#run-it)
- [What it checks, and why those three](#what-it-checks-and-why-those-three)
- [The report](#the-report)
- [The grounding problem (read this one)](#the-grounding-problem-read-this-one)
- [What's real and what isn't](#whats-real-and-what-isnt)
- [What I cut, and why](#what-i-cut-and-why)
- [What I got wrong first, and fixed](#what-i-got-wrong-first-and-fixed)
- [The real reports](#the-real-reports)
- [What I'd build next, in priority order](#what-id-build-next-in-priority-order)
- [Assumptions I made](#assumptions-i-made)
- [Sources](#sources)
- [Layout](#layout)

---

## Run it

Needs Node 20.9+ and pnpm.

```bash
pnpm install
pnpm exec playwright install chromium   # one page load per audit, for the raw-vs-rendered check
cp .env.example .env.local              # then paste in two free API keys
pnpm dev                                # http://localhost:3000
```

| Key | Cost | Used for |
| --- | --- | --- |
| `GROQ_API_KEY` | free, no card | The content judgements and rewrites in Check 3. **Required.** |
| `OPENROUTER_API_KEY` | ~$0.005/question | Check 1's two best engines: Perplexity itself, and an OpenAI model with live search |
| `EXA_API_KEY` | free tier | Check 1 via Exa's grounded `/answer` endpoint |
| `GEMINI_API_KEY` | free tier won't work | Check 1, *only* on a billing-enabled project — see [the grounding problem](#the-grounding-problem-read-this-one) |

Set `GROQ_API_KEY` plus **at least one** Check 1 engine. The cheapest complete
setup is **Groq + Exa**, both free tier — that runs all three checks with nothing
reported as unmeasured.

More than one engine is better, though, and not for redundancy: each engine is
queried independently, so two engines means twelve observations across six
questions instead of six. With one engine each tier of Check 1 rests on two
answers, and a single odd result moves the score more than it should. If you can
fund one paid engine, make it `perplexity/sonar` — it is the only option here that
is a product your customers actually use rather than a stand-in for one.

**It runs with none of them.** Every check that needs a key is then reported as
*unmeasured*, with the reason, and its weight is removed from the score rather
than counted as a zero. The one thing this tool will not do is guess.

A full audit takes **about two minutes** — roughly 60 seconds of deterministic
checks and 60 seconds of engine queries. Progress streams live.

Reports are saved to `reports/*.json` and get a permanent URL. Three real ones are
committed in this repo — see [the example reports](#the-real-reports).

Command line, if you prefer:

```bash
curl -N -X POST localhost:3000/api/audit \
  -H 'content-type: application/json' \
  -d '{"url":"monmouthcoffee.co.uk"}'
```

---

## What it checks, and why those three

The brief said go deep, not wide, and defend every check. Three checks, and they
form a chain: **can you be found → can you be read → are you worth quoting.**
Each one only matters if the one before it passes.

### Check 1 — AI Answer Presence (45% of the score)

Six questions a real customer would ask, put to **every configured AI engine**,
recording **which pages each one actually retrieved** to write its answer.

The engines, and what a result from each is actually evidence of — because that
distinction is the difference between an audit and a horoscope:

| Engine | What it is | Strength of evidence |
| --- | --- | --- |
| `perplexity/sonar` | **Perplexity itself**, via OpenRouter | Strongest. One of the products your customers actually use. |
| `openai/gpt-4o-mini:online` | An OpenAI model with live web search | Strong. Same retrieve-then-answer shape as ChatGPT search; not the ChatGPT product. |
| Exa `/answer` | A neural search API with a grounded answer endpoint | Good. A real retrieval-augmented answer, but a developer API rather than a consumer assistant. |
| Gemini + Google Search grounding | Google's own index | Would be strongest for AI Overviews. Paid tier only — see below. |
| `groq/compound` | Free hosted agentic search | Last resort. Mostly returns HTTP 413 on the free tier; used only when nothing else is configured. |

Every report names the engines it used, the model IDs, and — for any engine that
did not run — the exact reason it didn't.

This is the only check that observes the outcome. Checks 2 and 3 are hypotheses
about *why* a business is invisible; this one measures whether it is. It gets the
largest weight for that reason — but deliberately not a majority, because one
engine's behaviour on one afternoon is a sample, not the truth.

The questions are split into three tiers because "am I visible in AI search" is
really three different business questions:

- **Discovery** (50% of this check) — *"I need an emergency plumber in Leeds. Who
  are the best ones and why?"* No brand name in the question. This is where
  customers who have never heard of you come from, and where businesses that rank
  well on Google are most often absent entirely.
- **Brand** (30%) — *"What is X? Are they any good?"* Failing here is the
  emergency: a customer who already has your card gets nothing, or gets a
  different business with a similar name.
- **Comparison** (20%) — the shortlist and the price question. Being missing here
  means being excluded after you were already considered.

Scoring per answer, and why the gaps are sized this way:

| Observed | Points | |
| --- | --- | --- |
| Cited, in the first three sources | 1.00 | the win |
| Cited, further down | 0.70 | present, but behind competitors |
| Named in the answer, your site not used | 0.35 | brand recall, and no control over the description |
| Absent | 0.00 | the engine searched; you weren't in it |
| **Engine ran no search at all** | *excluded* | see below |

**The thing I didn't expect to find.** On brand questions, the engine frequently
answers *without searching the web at all* — zero retrieval, straight from model
memory. My first instinct was to score that as "absent". That would have been
inventing a result: no retrieval happened, so nothing was observed about whether
the site is citable. It's now excluded from the score and gets its own finding,
because it's a **different and worse problem**: when an engine cites pages you can
fix the pages, but when it answers from memory there is nothing to correct. The
description comes from whatever was in the training data — an old price, a
previous owner, a competitor confused with you.

**The competitor leaderboard.** Every domain the engine cited instead, ranked by
how many questions it won. This is the part business owners react to, and the
competitive set inside AI answers is routinely *not* the one they know from Google.

**The source-pool finding** is the one I'd argue hardest for keeping. The report
classifies what *kind* of page the engine retrieved — directory, review platform,
forum, local press, competitor website — because that determines where visibility
is actually won. If an engine answers "best X in Y" from Checkatrade, Reddit and a
local newspaper, then no amount of work on your own website gets you into that
answer. You have to be present in those sources. That's the cheapest and fastest
visibility available to a small business and it's usually free, and it only became
visible to me by looking at what got cited rather than just whether the target did.

### Check 2 — AI Crawlability (30% of the score)

Whether each engine can physically fetch and read the pages. Three layers,
because a site can pass one and fail the next.

**Layer 1: retrieval crawlers versus training crawlers.** This is the distinction
the whole check is built on, and I haven't seen a tool make it:

- **Retrieval** crawlers (`OAI-SearchBot`, `ChatGPT-User`, `Claude-SearchBot`,
  `Claude-User`, `PerplexityBot`, `Perplexity-User`) fetch your page so an
  assistant can quote it in an answer **today**. Block one and you are uncitable
  in that product, now.
- **Training** crawlers (`GPTBot`, `ClaudeBot`, `CCBot`, `Applebot-Extended`,
  `meta-externalagent`) collect pages to build future models. Blocking those is a
  legitimate business choice that costs you long-term brand recall and *nothing
  today*.

A great many sites pasted a "block AI bots" snippet in 2023 that hit both, and
believe they only opted out of training. Weighting them equally would hide the
expensive half of that mistake, so retrieval crawlers carry 50% of this check and
training crawlers 5%.

The audit of `monmouthcoffee.co.uk` in this repo is exactly this case in the
opposite direction: Cloudflare's managed block disallows eight training crawlers
and leaves every retrieval crawler allowed. A tool that counted blocked bots would
scream. The correct answer — and the one the report gives — is that their AI search
visibility is intact and their long-term model presence is the thing they've traded
away.

**Layer 2: the live edge probe.** robots.txt is a *request*; a firewall rule is
*enforcement*. A site can allow every AI crawler in robots.txt while Cloudflare's
"Block AI bots" toggle returns 403 to all of them. The owner cannot see this from
their own browser. So the audit fetches the same URL several times, changing only
the user-agent, and compares against the browser baseline.

This carries an honest caveat printed in the report: some firewalls verify
crawlers by IP, so they'd refuse our test request even while accepting the real
crawler. That makes it strong evidence, not proof, and each such finding says how
to confirm it in about a minute. **Googlebot is deliberately not probed** — most
WAFs verify it by reverse DNS, so a spoofed request from this machine gets refused
*correctly*, and reporting that would manufacture a false "you are blocking
Google" finding.

**Layer 3: readable without JavaScript.** The page is fetched twice — plain HTTP,
and in real Chromium — and diffed. Google renders JavaScript before indexing; the
crawlers run by OpenAI, Anthropic and Perplexity are far less reliable at it. So
content that only exists after scripts run is content they may never read.

**Also: the `Content-Signal` directive.** Cloudflare now injects a machine-readable
permissions line into robots.txt — `Content-Signal: search=yes,ai-train=no,use=reference`
— which doubles as an express reservation of rights under EU copyright law. The
`ai-input` value specifically governs whether your content may be used in a
generative answer, so `ai-input=no` is a site formally asking to be left out of AI
search. I added this because I found it on a real audit target, and because an
owner may not know their CDN made that decision for them.

### Check 3 — Citation-Worthiness (25% of the score)

Once an engine can read the page, why would it quote you rather than the next
result?

Every signal here maps to a content technique that Aggarwal et al., *"GEO:
Generative Engine Optimization"* (KDD 2024, [arXiv:2311.09735](https://arxiv.org/abs/2311.09735))
**measured** against real generative engines across 10,000 queries. The weights
follow their reported effect sizes rather than my taste:

| Signal | Weight | Paper's finding |
| --- | --- | --- |
| Quotes from named people | 0.24 | Quotation Addition, the largest single lift (+25-40% citation share) |
| Concrete numbers instead of vague claims | 0.23 | Statistics Addition (+24-37%) |
| Links to outside sources | 0.21 | Cite Sources (+22-30%, largest gains for lower-ranked sites — i.e. most small businesses) |
| Says something only you could say | 0.19 | *Not from the paper* — Google's own guidance on non-commodity content |
| How easy the writing is to follow | 0.13 | Fluency Optimisation (+15-30%); Flesch is an admitted weak proxy |
| Keyword stuffing | −15 max | Tested and found **flat to negative** — on Perplexity it did worse than changing nothing |

The stuffing penalty is worth dwelling on: it's the one check here that tells a
business to *stop* doing something an SEO consultant may have sold them.

Four of those five are computed deterministically — free, reproducible, no model
involved. Two things genuinely need a language model:

1. **"Could a competitor say this?"** Google states plainly that unique,
   first-hand content is the strongest thing a site owner can do for AI features,
   above any technical trick. So a model reads the copy and quotes back the lines
   that are interchangeable with any competitor's. **Every quote is verified to
   appear verbatim in the source text before it's shown** — anything the model
   paraphrased is discarded, because presenting invented text to an owner as
   something they wrote would be unforgivable.
2. **The rewrites.** The three weakest paragraphs, rewritten applying the paper's
   highest-effect techniques, ready to paste. The prompt forbids inventing a
   statistic, a customer name, a quote or an award — where a real figure is needed
   it leaves a `[bracketed placeholder]` telling the owner exactly what to supply.
   A fabricated number in a business-facing report is worse than no advice at all.

---

## The report

The report is the product, so: **no number appears without the arithmetic that
produced it, and no finding appears without the raw observation behind it.** Both
are enforced by the types — `ScoreComponent` requires a `math` string,
`Finding` requires an `evidence[]` array.

- **The score expands all the way down.** 45% × Presence + 30% × Crawlability +
  25% × Worthiness, then each of those into sub-scores, then each sub-score into
  the individual queries, robots.txt lines and word counts it came from.
- **Caps, because averages lie about gates.** A site with excellent writing that
  refuses every AI retrieval crawler is not "70/100, room to improve" — it is
  uncitable. Blocking all three major engines caps the total at 35; a `noindex`
  homepage caps it at 30. The report says which cap applied and why.
- **Unmeasured ≠ zero.** A check that couldn't run is marked unmeasured, its
  weight is redistributed, and the band label changes to "readiness only" so the
  headline can't claim engines cite you when that was never tested.
- **Fixes are copy-pasteable.** A corrected robots.txt block, a testimonial
  template, the rewritten paragraphs, a terminal command to verify the JS fix.
- **Ordered by impact ÷ effort, banded by severity.** Pure ratio ordering is what
  the brief asks for literally, and on the first real run it put *"stop repeating a
  phrase"* (impact 2, effort 1, ratio 2.0) above *"most of your page is invisible
  to AI crawlers"* (impact 5, effort 4, ratio 1.25). The trivial win genuinely is
  cheaper per hour and genuinely is the wrong thing to do first, so critical items
  now sort first and the ratio orders within each band. The ratio is still printed
  on every row so you can argue with the ordering.
- **Written for a business owner.** No jargon in any title; jargon explained inline
  on first use. Every fix says who does it — `You, today` versus
  `Your web developer` versus `Your hosting provider` — and how long it takes.
- **A "what this report cannot tell you" section**, always.

---

## The grounding problem (read this one)

The plan for this tool assumed Gemini's free tier could do Google Search
grounding, because Gemini returns the list of pages it retrieved — and that list
*is* the evidence Check 1 rests on.

It can't, any more. Measured on a fresh free key:

- ungrounded `generateContent` → **200 OK**
- the identical request with the `google_search` tool attached → **429
  RESOURCE_EXHAUSTED**, every time, no retry hint

The key is valid; grounding is a paid feature. Separately, `gemini-2.5-flash` is
*listed* by the models endpoint on a new key and then 404s with "no longer
available to new users" — so a model list is not an availability signal.

I did not want to fake this, mock it, or quietly drop Check 1. So **engines became
a registry** — tried in preference order, probed lazily, each recording the exact
reason it couldn't run. Gemini is still tried first, because grounding against
Google's own index is what would actually evidence AI Overviews; if billing is
ever enabled on the key it starts being used again with no code change.

Then I worked down the list of what a free or near-free account can actually do:

- **`groq/compound`** (free) performs live web search and returns its results. It
  worked in isolated tests and then failed on every real audit: six back-to-back
  questions produced six `HTTP 413`s. The free tier admits about 8,000 tokens per
  request and one search-backed answer needs more, so waiting doesn't help — it's
  a size ceiling, not a spend budget. `groq/compound-mini` has 9× the token budget
  and returns 413 on *every* search request; its context can't hold the results.
  Measured, not assumed. It survives as a last-resort fallback.
- **OpenRouter** solved it, and upgraded the check in the process. `perplexity/sonar`
  is *Perplexity itself* — for a GEO audit that's the most faithful engine
  available, because it's one of the products businesses are actually invisible
  inside rather than a proxy for one. `openai/gpt-4o-mini:online` stands in for
  ChatGPT-with-search. Both return their citations. About $0.005 a question.
- **Exa `/answer`** covers the free-tier case. Deliberately `/answer` and not
  `/search`: a ranked result list is the retrieval layer, not an AI answer, and
  scoring a business against one would quietly turn this back into a ranking tool.

**No engine here is ChatGPT or Claude itself.** Neither has an API that returns
the sources behind a consumer answer. Pretending otherwise would be the "fake
result presented as real" the brief calls an instant no — so those are checked by
hand, in `manual-checks/`, and labelled as hand-recorded everywhere they appear.

One more consequence worth stating: because reports persist every raw observation,
`POST /api/report/<slug>/rescore` re-derives the score and findings from stored
evidence without re-querying anything. Retuning a weight doesn't cost an API call,
and it doesn't silently restamp the evidence date either.

---

## What's real and what isn't

**Real, computed live on every run:** the HTTP fetches, robots.txt parsing and
per-bot rule matching, the live user-agent probes, the Chromium render diff, the
`Content-Signal` parse, every deterministic content signal, all scoring and
prioritisation, and the AI engine queries with the sources they returned.

**Real, generated by a language model:** business identity inference, the
"could a competitor say this?" judgement, and the paragraph rewrites. Each is
labelled in the report with the model that produced it. Model quotes are verified
verbatim against the page before display; rewrites use bracketed placeholders
rather than invented figures.

**Hand-entered by a human:** the ChatGPT/Claude/Perplexity spot-check table, only
when a `manual-checks/<domain>.json` file exists. Labelled as hand-recorded
wherever it appears. No file means an empty section.

**Mocked: nothing.** There is no fixture data, no sample report, no placeholder
finding. Anything that cannot be measured says so and is excluded from the score.

---

## What I cut, and why

- **llms.txt scoring.** Checked, reported as a footnote, deliberately **not
  scored**. Google states outright that Google Search ignores it and no major
  engine has confirmed using it. A lot of "AI SEO" advice recommends it; scoring
  it would be scoring folklore. It's in the report so you can see it was
  considered rather than forgotten.
- **schema.org / structured data as a scored item.** Google's guidance says it
  isn't required for AI features. It's read for business identity — it's the most
  reliable source of the trading name — but it doesn't earn or lose points.
- **Generic technical SEO** — page speed, meta tag completeness, backlinks, header
  hierarchy, image alt text. All Google-ranking factors, none of them
  GEO-specific. Including them would pad the report and dilute the three checks
  that are actually about AI answers.
- **Content "chunking" advice.** Google explicitly calls it a myth. The report
  never tells an owner to restructure prose into robotic Q&A blocks.
- **Crawling the whole site.** The homepage plus up to four substantial pages
  chosen by URL heuristics. One Chromium page load per audit. Deeper crawling
  would add cost and runtime for very little that changes the diagnosis.
- **Auth, accounts, billing, a database.** Per the brief. An audit is one run with
  no relationships to model, so reports are JSON files — which also makes the
  three example reports a committable artefact rather than a screenshot.
- **Tracking visibility over time.** The single most valuable missing feature, and
  the first thing I'd build next. It needs storage and scheduling, which is a
  different product shape.
- **A PDF export.** The report prints cleanly from the browser, which covers the
  same need for the cost of Ctrl-P. A rendering pipeline would have been a day of
  work for a slightly nicer page break.

---

## What I got wrong first, and fixed

Worth recording, because the calibration was the hard part — not the plumbing.
Every one of these was found by running the tool against a real site and reading
the output sceptically.

- **A real coffee roaster got a *critical* finding headlined "your website tells
  Google not to read it" — while its robots.txt allowed Googlebot in full.** The
  finding fired because `Google-Extended` was blocked. But Google-Extended is a
  permission token, not a crawler: it gates the Gemini app and has no effect on
  Googlebot, Search, or AI Overviews. It now has its own medium-severity finding
  that spells out exactly which surfaces are and aren't affected. This is the
  failure mode I was most worried about — a confident, well-evidenced, *wrong*
  claim that would send an owner chasing a problem they don't have.
- **A bakery scored 100/100 for "concrete numbers".** It had 169 figures per
  5,000 words — all menu prices. A price list is not a citable statistic. Figures
  now only count inside sentences of 10-60 words, deduped per page, max 3 per
  sentence. The 60-word ceiling matters: a product grid has no punctuation, so the
  whole grid arrives as one run-on "sentence" and smuggles forty prices past a
  minimum-length check. Score went 100 → 45, which is correct.
- **The same site scored 100/100 for "quotes from named people" with zero
  attributed quotes.** It had 18 anonymous customer reviews and generous partial
  credit. Unattributed quotes are now capped at 0.6 of the 3-quote target, so a
  wall of anonymous testimonials can't reach full marks — and the real finding
  ("18 customer quotes, not one with a name on it") fires instead.
- **It was accused of keyword stuffing for the phrase "regular price"** — 140
  occurrences, all from Shopify's visually-hidden price labels. Interface text was
  being read as prose. Now: screen-reader-only text, cart furniture and forms are
  stripped, `<main>` is preferred over `<body>`, and commerce vocabulary is
  excluded from n-gram analysis.
- **Three phone numbers reported as "missing from your HTML"** were CSS decimals
  like `0.714285705` matched by a loose regex. Phones now come from `tel:` links
  first, and comparison is digits-only so formatting differences don't produce
  false positives.
- **A business was named `GAIL&#39;s` throughout a report.** Its JSON-LD contains
  raw HTML entities, which browsers never decode inside a `<script>` block.
  Decoded with the parser now.
- **The prioritised list recommended fixing a trivial phrase repetition before a
  critical crawlability blocker.** See the severity-banding note above.
- **"I need a london plumbing service in London."** The inferred category already
  contained the town, and the query builder appended it again. The town is now
  stripped from the category before the questions are built.

---

## The real reports

Committed as JSON in [`reports/`](reports/) and viewable at `/report/<slug>` with
the app running. Real businesses, real runs, nothing edited.

Three were the brief's ask. **Hook & Son is a deliberate control case** — a small
raw-milk dairy that scores 86/100 and is cited in all six answers. A tool that
tells every business it is invisible is not measuring anything, so it mattered to
find one the scoring says is doing fine. Its report is mostly "protect this", and
its top recommendation is about the review sites and directories it is already
winning on.

Note the engine column: the first two were audited before the OpenRouter trial
credit ran out, the last two on Exa. Each report names its own engines and states
what that evidence is worth, rather than presenting them as interchangeable.

<!-- REPORTS_TABLE -->

| Business | Score | Cited in AI answers | Engines used | The headline finding |
| --- | --- | --- | --- | --- |
| **Daunt Books**<br>independent bookshop<br>[`dauntbooks-co-uk-2026-08-060833.json`](reports/dauntbooks-co-uk-2026-08-060833.json) | 54/100<br>Inconsistent | 4 of 12 answers | Perplexity, OpenAI GPT-4o mini with live web search | You are missing from some of the questions that bring new customers |
| **Hook & Son**<br>raw dairy farm<br>[`hookandson-co-uk-2026-08-060910.json`](reports/hookandson-co-uk-2026-08-060910.json) | 86/100<br>Strong | 6 of 6 answers | Exa answer engine | These are the pages AI engines actually read to answer questions about your category |
| **Monmouth Coffee Company**<br>specialty coffee roaster<br>[`monmouthcoffee-co-uk-2026-08-060831.json`](reports/monmouthcoffee-co-uk-2026-08-060831.json) | 37/100<br>Barely present | 2 of 12 answers | Perplexity, OpenAI GPT-4o mini with live web search | Your hosting or firewall is turning AI crawlers away, even though robots.txt allows them |
| **Pimlico Plumbers**<br>plumbing services<br>[`pimlicoplumbers-com-2026-08-060858.json`](reports/pimlicoplumbers-com-2026-08-060858.json) | 56/100<br>Inconsistent | 1 of 6 answers | Exa answer engine | When customers ask AI for a recommendation in your category, you are never in the answer |

---

## What I'd build next, in priority order

1. **Tracking over time.** A single audit is a snapshot of a non-deterministic
   system. The valuable product is "your AI visibility moved from 2/6 questions to
   4/6 after you fixed the robots.txt", and it's the only way to prove any of this
   advice works. Needs storage, scheduling, and re-running a fixed query set.
2. **More engines, properly.** Perplexity's API has native search and citations
   and would be the most faithful engine here. OpenAI's web-search tool would give
   a real ChatGPT-search signal. Both are paid; both would replace hand-recorded
   spot checks with automated evidence, and the engine registry is already shaped
   to take them.
3. **Search Console OAuth.** Google's own AI-features performance report sits
   behind the owner's login. Pulling it would let the report compare what Google
   says about their AI impressions against what Check 1 observed — the single
   biggest blind spot right now.
4. **Domain-adaptive weighting.** The paper found effect sizes vary by subject
   area — statistics help most in law and government, quotations most in history
   and society. The category is already inferred, so the Check 3 weights could
   follow the paper's per-domain table instead of its overall averages.
5. **Verify the fixes.** Re-fetch after a change and confirm the copy-pasted
   robots.txt block actually went live, the rewritten paragraph is actually on the
   page. Closing that loop is what turns an audit into a service.
6. **Wire up the manual spot checks properly** — a small form that writes
   `manual-checks/<domain>.json`, so the person doing the ChatGPT pass isn't
   editing JSON by hand.

---

## Assumptions I made

- **The customer is a small or medium business owner, not an SEO consultant.**
  That decided the tone, the "who does it" labels, and the choice to explain
  jargon inline rather than assume it.
- **Three checks done properly beat twelve that tick boxes**, per the brief. Every
  candidate check that couldn't cite a reason to exist got cut.
- **British English and UK-centric examples**, since the test businesses are UK.
  Nothing in the code is UK-specific except a few press domains and the phone
  number pattern.
- **An audit that says "I couldn't measure this" is more valuable than one that
  guesses.** This is the single most load-bearing decision in the codebase and it
  shows up everywhere: unmeasured checks, excluded no-retrieval answers, verified
  model quotes, the unprobed Googlebot, the caveat on the edge probe.

## Sources

- Google Search Central, [*Optimizing your website for generative AI features on
  Google Search*](https://developers.google.com/search/docs/appearance/ai-features)
  — the basis for treating AI Overviews as an ordinary index-eligibility question,
  and for not scoring llms.txt, structured data, or content chunking.
- Aggarwal, Murahari, Rajpurohit, Kalyan, Narasimhan, Deshpande, [*GEO: Generative
  Engine Optimization*](https://arxiv.org/abs/2311.09735), KDD 2024 — the
  controlled study behind every weight in Check 3. Its own stated limitation
  applies and is repeated in each report: it was run against GPT-3.5-era engines
  and Perplexity in 2023-24, so it's a strong prior, not a guarantee about how
  every current engine behaves.
- Crawler names, purposes and user-agent strings from the operators' published
  crawler documentation (OpenAI, Anthropic, Perplexity, Google).

## Layout

```
lib/geo/
  audit.ts            orchestrator — runs the checks, assembles, saves
  types.ts            the report shape; `math` and `evidence` are required fields
  bots.ts             crawler registry, retrieval vs training, real UA strings
  scoring.ts          weights, caps, renormalisation when a check can't run
  findings.ts         measurements → evidenced findings → prioritised fixes
  queries.ts          the six questions, and why each is in the set
  html.ts             cheerio extraction, main-content selection, entity decoding
  render.ts           one Chromium page load, degrades gracefully if absent
  identity.ts         who the business is, with provenance for every field
  checks/             crawlability, credibility, signals, visibility
  providers/          engines.ts (Check 1 registry), groq.ts (text model)
components/report/    the report UI — server-rendered, printable
app/api/audit/        NDJSON streaming endpoint
manual-checks/        hand-recorded ChatGPT/Claude/Perplexity results
reports/              saved audits, permalinked at /report/<slug>
```

To add a check: emit a `ScoreComponent` with a `math` string from `scoring.ts`, and
a `Finding` with `evidence[]` and a `basis` from `findings.ts`. If you can't fill in
the `basis` — why the check exists — it doesn't belong in the report.
