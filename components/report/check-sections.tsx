import { BOTS } from '@/lib/geo/bots';
import type {
  CrawlabilityResult,
  CredibilityResult,
  VisibilityQueryResult,
  VisibilityResult,
} from '@/lib/geo/types';
import { round } from '@/lib/geo/util';
import { Card, Chip, Disclosure, EvidenceView, ScoreBar } from './ui';

/* ========================== Check 1 — visibility =========================== */

const OUTCOME: Record<VisibilityQueryResult['outcome'], { label: string; className: string }> = {
  cited_top3: { label: 'Cited, top 3', className: 'text-good' },
  cited: { label: 'Cited', className: 'text-accent' },
  mentioned_not_cited: { label: 'Named, not cited', className: 'text-high' },
  absent: { label: 'Absent', className: 'text-critical' },
  no_retrieval: { label: 'No search run', className: 'text-faint' },
};

export function VisibilitySection({ visibility, targetDomain }: { visibility: VisibilityResult; targetDomain: string }) {
  if (!visibility.available) {
    return (
      <div className="space-y-5">
        <Card className="border-medium/30 bg-medium-soft p-5">
          <p className="text-[15px] font-medium text-ink">This check could not be scored.</p>
          <p className="mt-1.5 max-w-[70ch] text-[14px] leading-relaxed text-muted">{visibility.unavailableReason}</p>
        </Card>
        {visibility.manualSpotChecks.length > 0 && <ManualChecks visibility={visibility} />}
      </div>
    );
  }

  const ok = visibility.queries.filter((q) => q.status === 'ok' && q.retrieved);
  const memoryOnly = visibility.queries.filter((q) => q.status === 'ok' && !q.retrieved);
  const failed = visibility.queries.filter((q) => q.status === 'error');

  return (
    <div className="space-y-6">
      <Card className="overflow-hidden">
        <div className="border-b border-rule bg-sunken px-4 py-3">
          <p className="text-xs font-medium text-muted">
            Every question where the engine searched the web, and what came back. Asked of{' '}
            {visibility.engines
              .filter((e) => e.used)
              .map((e) => e.label)
              .join(' and ') || 'no engine'}
            .
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-rule">
                <th className="px-4 py-2.5 font-semibold text-ink">Question a customer would ask</th>
                <th className="px-4 py-2.5 font-semibold text-ink whitespace-nowrap">Type</th>
                <th className="px-4 py-2.5 font-semibold text-ink whitespace-nowrap">You appeared?</th>
                <th className="px-4 py-2.5 font-semibold text-ink">Pages the engine used to answer</th>
              </tr>
            </thead>
            <tbody>
              {ok.map((q) => (
                <tr key={`${q.engineId}-${q.query}`} className="border-b border-rule/60 align-top last:border-0">
                  <td className="px-4 py-3 leading-relaxed text-ink">{q.query}</td>
                  <td className="px-4 py-3 text-muted capitalize whitespace-nowrap">{q.tier}</td>
                  <td className={`px-4 py-3 font-medium whitespace-nowrap ${OUTCOME[q.outcome].className}`}>
                    {OUTCOME[q.outcome].label}
                  </td>
                  <td className="px-4 py-3 leading-relaxed text-muted">
                    {q.sources.length === 0
                      ? '(the engine cited nothing)'
                      : q.sources.slice(0, 6).map((s, i) => (
                          <span key={s.url}>
                            {i > 0 && ', '}
                            <span className={s.isTarget ? 'font-semibold text-good' : ''}>{s.domain}</span>
                          </span>
                        ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {memoryOnly.length > 0 && (
        <Card className="overflow-hidden">
          <div className="border-b border-rule bg-sunken px-4 py-2.5">
            <p className="text-xs font-medium text-muted">
              Answers written from model memory — no web search performed, so excluded from the score
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-rule">
                  <th className="px-4 py-2.5 font-semibold text-ink">Question</th>
                  <th className="px-4 py-2.5 font-semibold text-ink whitespace-nowrap">Engine</th>
                  <th className="px-4 py-2.5 font-semibold text-ink">What it said, unprompted by any source</th>
                </tr>
              </thead>
              <tbody>
                {memoryOnly.map((q) => (
                  <tr key={`${q.engineId}-mem-${q.query}`} className="border-b border-rule/60 align-top last:border-0">
                    <td className="px-4 py-3 leading-relaxed text-ink">{q.query}</td>
                    <td className="px-4 py-3 text-muted whitespace-nowrap">{q.engine}</td>
                    <td className="px-4 py-3 leading-relaxed text-muted">{q.answer.slice(0, 260)}…</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {failed.length > 0 && (
        <Card className="border-medium/30 bg-medium-soft p-4">
          <p className="text-[13px] font-medium text-medium">
            {failed.length} question(s) failed and were excluded from the score rather than counted as absent:
          </p>
          <ul className="mt-1.5 space-y-1 text-[13px] text-muted">
            {failed.map((q) => (
              <li key={q.query}>
                “{q.query}” — {q.error}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {visibility.competitorLeaderboard.length > 0 && (
        <div>
          <h3 className="text-[17px] font-semibold tracking-tight text-ink">
            Who the engine cited instead of {targetDomain}
          </h3>
          <p className="mt-1.5 max-w-[70ch] text-[14px] leading-relaxed text-muted">
            Ranked by how many of our questions each source was used for. This is the actual competitive set inside AI
            answers — it is often not the same as the competitive set on Google.
          </p>
          <Card className="mt-4 overflow-hidden">
            <div className="divide-y divide-rule/70">
              {visibility.competitorLeaderboard.slice(0, 8).map((c) => (
                <div key={c.domain} className="flex items-center gap-4 px-4 py-3">
                  <span className="w-52 shrink-0 truncate font-mono text-[13px] text-ink">{c.domain}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-sunken">
                    <div
                      className="h-full rounded-full bg-accent"
                      style={{
                        width: `${(c.citations / Math.max(1, visibility.competitorLeaderboard[0].citations)) * 100}%`,
                      }}
                    />
                  </div>
                  <span className="w-24 shrink-0 text-right font-mono text-[12px] text-muted">
                    {c.citations} question{c.citations === 1 ? '' : 's'}
                  </span>
                </div>
              ))}
            </div>
          </Card>
          <div className="mt-3 flex items-center gap-3 rounded-lg border border-rule bg-sunken px-4 py-2.5">
            <span className="font-mono text-[13px] font-semibold text-ink">{targetDomain}</span>
            <span className="text-[13px] text-muted">
              cited on {visibility.targetCitations} of {ok.length} questions
            </span>
          </div>
        </div>
      )}

      <div>
        <h3 className="text-[17px] font-semibold tracking-tight text-ink">The full transcripts</h3>
        <p className="mt-1.5 max-w-[70ch] text-[14px] leading-relaxed text-muted">
          Word for word, including the searches the engine chose to run. Nothing here is summarised or paraphrased by us.
        </p>
        <div className="mt-4 space-y-3">
          {[...ok, ...memoryOnly].map((q) => (
            <Disclosure
              key={`${q.engineId}-t-${q.query}`}
              summary={
                <span className="flex flex-wrap items-center gap-2">
                  <span className={`font-mono text-[11px] font-semibold uppercase ${OUTCOME[q.outcome].className}`}>
                    {OUTCOME[q.outcome].label}
                  </span>
                  <span className="text-muted">“{q.query}”</span>
                  <span className="font-mono text-[10px] text-faint">{q.model}</span>
                </span>
              }
            >
              <div className="space-y-4">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">
                    Why this question is in the set
                  </p>
                  <p className="mt-1 max-w-[72ch] text-[14px] leading-relaxed text-muted">{q.rationale}</p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">
                    Searches the engine actually ran
                  </p>
                  <p className="mt-1 font-mono text-[12.5px] text-ink">
                    {q.engineSearches.length > 0
                      ? q.engineSearches.map((s) => `“${s}”`).join('  ·  ')
                      : q.retrieved
                        ? '(the engine retrieved sources but did not report its search terms)'
                        : '(none — the engine answered from model memory without searching)'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">The answer it gave</p>
                  <blockquote className="mt-1.5 border-l-2 border-rule-strong pl-3 text-[14px] leading-relaxed whitespace-pre-line text-ink">
                    {q.answer || '(no answer text returned)'}
                  </blockquote>
                </div>
                {q.sources.length > 0 && (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">
                      Sources it retrieved, in order
                    </p>
                    <ol className="mt-1.5 space-y-1">
                      {q.sources.map((s) => (
                        <li key={s.url} className="flex gap-2 text-[13px]">
                          <span className="font-mono text-faint">{s.position}.</span>
                          <a
                            href={s.url}
                            target="_blank"
                            rel="noreferrer noopener"
                            className={`min-w-0 break-all underline decoration-rule-strong underline-offset-2 hover:decoration-ink ${
                              s.isTarget ? 'font-semibold text-good' : 'text-muted'
                            }`}
                          >
                            {s.domain}
                            {s.isTarget && ' — this is you'}
                          </a>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </div>
            </Disclosure>
          ))}
        </div>
      </div>

      {visibility.manualSpotChecks.length > 0 && <ManualChecks visibility={visibility} />}
    </div>
  );
}

function ManualChecks({ visibility }: { visibility: VisibilityResult }) {
  return (
    <div>
      <h3 className="text-[17px] font-semibold tracking-tight text-ink">
        Hand-recorded checks in ChatGPT, Claude and Perplexity
      </h3>
      <p className="mt-1.5 max-w-[70ch] text-[14px] leading-relaxed text-muted">
        These engines have no free API that returns the sources behind an answer, so a person typed the same questions
        into each app and recorded what came back.{' '}
        <strong className="font-semibold text-ink">
          Everything in this table was recorded by hand, not generated by this tool.
        </strong>
      </p>
      <Card className="mt-4 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-rule">
                <th className="px-4 py-2.5 font-semibold text-ink">Engine</th>
                <th className="px-4 py-2.5 font-semibold text-ink">Question typed in</th>
                <th className="px-4 py-2.5 font-semibold text-ink whitespace-nowrap">Appeared?</th>
                <th className="px-4 py-2.5 font-semibold text-ink">What was recorded</th>
                <th className="px-4 py-2.5 font-semibold text-ink whitespace-nowrap">When</th>
              </tr>
            </thead>
            <tbody>
              {visibility.manualSpotChecks.map((m, i) => (
                <tr key={i} className="border-b border-rule/60 align-top last:border-0">
                  <td className="px-4 py-3 font-medium text-ink whitespace-nowrap">{m.engine}</td>
                  <td className="px-4 py-3 leading-relaxed text-muted">{m.query}</td>
                  <td className={`px-4 py-3 font-medium whitespace-nowrap ${m.appeared ? 'text-good' : 'text-critical'}`}>
                    {m.appeared ? 'Yes' : 'No'}
                  </td>
                  <td className="px-4 py-3 leading-relaxed text-muted">
                    {m.notes}
                    {m.citedInstead && m.citedInstead.length > 0 && (
                      <span className="mt-1 block font-mono text-[12px] text-faint">
                        Cited instead: {m.citedInstead.join(', ')}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-[12px] text-faint whitespace-nowrap">{m.recordedAt}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

/* ========================= Check 2 — crawlability ========================== */

export function CrawlabilitySection({ crawlability }: { crawlability: CrawlabilityResult }) {
  const retrieval = crawlability.bots.filter((b) => b.purpose === 'retrieval');
  const training = crawlability.bots.filter((b) => b.purpose === 'training');
  const specByToken = new Map(BOTS.map((b) => [b.token, b]));

  return (
    <div className="space-y-7">
      <div className="rounded-lg border border-rule bg-sunken px-4 py-3.5">
        <p className="max-w-[74ch] text-[14px] leading-relaxed text-muted">
          <strong className="font-semibold text-ink">The distinction that matters here.</strong> Each AI company runs two
          different kinds of crawler. <strong className="font-semibold text-ink">Retrieval</strong> crawlers fetch your
          page so an assistant can quote it in an answer <em>today</em> — blocking one makes you uncitable in that
          product immediately. <strong className="font-semibold text-ink">Training</strong> crawlers collect pages to
          build future models — blocking those is a reasonable business choice and costs you nothing today. Most sites
          that blocked &ldquo;AI bots&rdquo; a couple of years ago blocked both without realising there was a difference.
        </p>
      </div>

      <BotTable title="Retrieval crawlers — can an AI assistant cite you right now?" bots={retrieval} specs={specByToken} />
      <BotTable
        title="Training crawlers — will future models know your brand exists?"
        bots={training}
        specs={specByToken}
        muted
      />

      <div>
        <h3 className="text-[17px] font-semibold tracking-tight text-ink">Google AI Overviews eligibility</h3>
        <p className="mt-1.5 max-w-[72ch] text-[14px] leading-relaxed text-muted">
          Google states that AI Overviews and AI Mode are built on the ordinary Search index through Googlebot. There is
          no separate Google AI crawler to satisfy and no AI-specific file to add — so the requirement here is plain
          indexability.
        </p>
        <Card className="mt-4 overflow-hidden">
          <div className="divide-y divide-rule/70">
            <Row label="Googlebot allowed in robots.txt" value={crawlability.google.googlebotAllowed ? 'Yes' : 'No'} ok={crawlability.google.googlebotAllowed} />
            <Row
              label="Homepage HTTP response"
              value={String(crawlability.google.httpStatus ?? 'no response')}
              ok={crawlability.google.httpStatus !== null && crawlability.google.httpStatus < 400}
            />
            <Row
              label="Marked “noindex”"
              value={crawlability.google.noindex ? `Yes — ${crawlability.google.noindexSource}` : 'No'}
              ok={!crawlability.google.noindex}
            />
            <Row label="Page title" value={crawlability.google.title || '(none)'} ok={crawlability.google.hasTitle} />
            <Row
              label="Meta description"
              value={crawlability.google.metaDescription || '(none)'}
              ok={crawlability.google.hasMetaDescription}
            />
          </div>
        </Card>
      </div>

      <div>
        <h3 className="text-[17px] font-semibold tracking-tight text-ink">What a crawler sees without JavaScript</h3>
        {crawlability.renderGap.available ? (
          <>
            <p className="mt-1.5 max-w-[72ch] text-[14px] leading-relaxed text-muted">
              We loaded your homepage twice: once as a plain request with no browser attached, and once in a real
              Chromium browser. Google runs JavaScript before indexing; the crawlers run by OpenAI, Anthropic and
              Perplexity are much less reliable at it.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <Stat label="Words a plain crawler gets" value={crawlability.renderGap.rawWords.toLocaleString()} />
              <Stat label="Words a browser gets" value={crawlability.renderGap.renderedWords.toLocaleString()} />
              <Stat label="Parity" value={`${round(crawlability.renderGap.parity * 100)}%`} />
            </div>
            <div className="mt-4">
              <EvidenceView
                evidence={{
                  kind: 'compare',
                  label: 'The first 400 characters each visitor receives',
                  beforeLabel: 'Plain request — what most AI crawlers get',
                  before: crawlability.renderGap.rawSample,
                  afterLabel: 'Full browser — what a person gets',
                  after: crawlability.renderGap.renderedSample,
                }}
              />
            </div>
          </>
        ) : (
          <p className="mt-2 rounded-lg border border-medium/30 bg-medium-soft px-4 py-3 text-[14px] text-medium">
            Not measured on this run: {crawlability.renderGap.unavailableReason} It was excluded from the score rather
            than guessed at.
          </p>
        )}
      </div>

      {crawlability.contentSignals.present && (
        <div className="rounded-lg border border-rule bg-sunken px-4 py-3.5">
          <p className="text-[14px] font-medium text-ink">
            Machine-readable AI permissions found{crawlability.contentSignals.cdnManaged ? ' (added by your CDN)' : ''}
          </p>
          <p className="mt-1.5 font-mono text-[12.5px] text-muted">{crawlability.contentSignals.raw}</p>
          <p className="mt-2 max-w-[74ch] text-[13px] leading-relaxed text-muted">
            Classic search indexing:{' '}
            <strong className="font-semibold text-ink">{crawlability.contentSignals.search ?? 'not stated'}</strong> · use
            in AI-generated answers:{' '}
            <strong
              className={`font-semibold ${crawlability.contentSignals.aiInput === 'no' ? 'text-critical' : 'text-ink'}`}
            >
              {crawlability.contentSignals.aiInput ?? 'not stated'}
            </strong>{' '}
            · AI model training:{' '}
            <strong className="font-semibold text-ink">{crawlability.contentSignals.aiTrain ?? 'not stated'}</strong>
          </p>
        </div>
      )}

      <Disclosure summary={<span className="text-muted">Your robots.txt, in full</span>}>
        <p className="mb-2 font-mono text-[12px] text-faint">
          {crawlability.robotsTxt.url} — HTTP {crawlability.robotsTxt.status ?? 'no response'}
        </p>
        <pre className="max-h-80 overflow-auto rounded-lg bg-code px-3 py-3 font-mono text-[12.5px] leading-relaxed text-ink">
          <code>{crawlability.robotsTxt.body ?? '(no robots.txt file — nothing is blocked by it)'}</code>
        </pre>
      </Disclosure>
    </div>
  );
}

function BotTable({
  title,
  bots,
  specs,
  muted = false,
}: {
  title: string;
  bots: CrawlabilityResult['bots'];
  specs: Map<string, { note?: string }>;
  muted?: boolean;
}) {
  return (
    <div>
      <h3 className={`text-[17px] font-semibold tracking-tight ${muted ? 'text-muted' : 'text-ink'}`}>{title}</h3>
      <Card className="mt-3 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-rule">
                <th className="px-4 py-2.5 font-semibold text-ink">Crawler</th>
                <th className="px-4 py-2.5 font-semibold text-ink whitespace-nowrap">robots.txt</th>
                <th className="px-4 py-2.5 font-semibold text-ink whitespace-nowrap">Live request</th>
                <th className="px-4 py-2.5 font-semibold text-ink">What it controls</th>
              </tr>
            </thead>
            <tbody>
              {bots.map((b) => {
                const blocked = b.robots === 'blocked';
                const edgeBlocked = b.probe?.blockedAtEdge;
                return (
                  <tr key={b.bot} className="border-b border-rule/60 align-top last:border-0">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className="font-mono text-ink">{b.bot}</span>
                      <span className="ml-2 text-faint">{b.operator}</span>
                    </td>
                    <td className={`px-4 py-3 font-medium whitespace-nowrap ${blocked ? 'text-critical' : 'text-good'}`}>
                      {b.robots === 'no-robots-file' ? 'no file' : blocked ? 'Blocked' : 'Allowed'}
                      {b.robotsRule && <span className="mt-0.5 block font-mono text-[11px] text-faint">{b.robotsRule}</span>}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {b.probe ? (
                        <span className={edgeBlocked ? 'font-medium text-critical' : 'text-good'}>
                          HTTP {b.probe.status ?? 'none'}
                          {edgeBlocked && <span className="mt-0.5 block text-[11px]">refused</span>}
                        </span>
                      ) : (
                        <span className="text-faint">not probed</span>
                      )}
                    </td>
                    <td className="px-4 py-3 leading-relaxed text-muted">
                      {b.affects}
                      {specs.get(b.bot)?.note && (
                        <span className="mt-1 block text-[12px] text-faint">{specs.get(b.bot)!.note}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function Row({ label, value, ok }: { label: string; value: string; ok: boolean }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-4 py-3">
      <span className="w-56 shrink-0 text-[13px] text-muted">{label}</span>
      <span className={`min-w-0 flex-1 text-[13px] ${ok ? 'text-ink' : 'font-medium text-critical'}`}>{value}</span>
      <span className={`font-mono text-[11px] font-semibold ${ok ? 'text-good' : 'text-critical'}`}>
        {ok ? 'PASS' : 'FAIL'}
      </span>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-rule bg-raised px-4 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">{label}</p>
      <p className="mt-1 font-mono text-xl text-ink">{value}</p>
    </div>
  );
}

/* ========================= Check 3 — credibility =========================== */

export function CredibilitySection({ credibility }: { credibility: CredibilityResult }) {
  return (
    <div className="space-y-7">
      <div className="rounded-lg border border-rule bg-sunken px-4 py-3.5">
        <p className="max-w-[74ch] text-[14px] leading-relaxed text-muted">
          These five signals are not general writing advice. Each one is a content technique that was{' '}
          <strong className="font-semibold text-ink">measured</strong> to change how often a source gets cited inside
          AI-generated answers, in a controlled study of 10,000 queries (Aggarwal et al., &ldquo;GEO: Generative Engine
          Optimization&rdquo;, KDD 2024). The weights below follow the effect sizes that study reported.
        </p>
      </div>

      <Card className="overflow-hidden">
        <div className="border-b border-rule bg-sunken px-4 py-2.5">
          <p className="text-xs font-medium text-muted">
            Pages read: {credibility.pagesAnalysed.map((p) => new URL(p.url).pathname).join(', ')} (
            {credibility.pagesAnalysed.reduce((s, p) => s + p.words, 0).toLocaleString()} words total)
          </p>
        </div>
        <div className="divide-y divide-rule/70">
          {credibility.signals.map((s) => (
            <div key={s.id} className="px-4 py-4">
              <p className="text-[14px] font-medium text-ink">{s.label}</p>
              <div className="mt-2">
                <ScoreBar score={s.score} />
              </div>
              <p className="mt-2 font-mono text-[11.5px] leading-relaxed text-muted">{s.math}</p>
              {s.examples.length > 0 && (
                <div className="mt-3 space-y-2">
                  {s.examples.map((e, i) => (
                    <div key={i} className="rounded-md border border-rule bg-sunken px-3 py-2">
                      <p className="text-[13px] leading-relaxed text-ink">&ldquo;{e.snippet}&rdquo;</p>
                      <p className="mt-1 text-[12px] leading-relaxed text-faint">
                        {e.note} <span className="font-mono">{new URL(e.pageUrl).pathname}</span>
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </Card>

      {credibility.commodityVerdict.available && (
        <div>
          <h3 className="text-[17px] font-semibold tracking-tight text-ink">
            Could a competitor say the same thing?
          </h3>
          <p className="mt-1.5 max-w-[72ch] text-[14px] leading-relaxed text-muted">
            Google names unique, first-hand content as the single highest-leverage thing a site owner can do for AI
            features — above any technical change. So we asked a language model to read your copy and quote back the
            lines that are interchangeable with any competitor&rsquo;s.
          </p>
          <Card className="mt-4 p-5">
            <div className="flex items-center gap-4">
              <span className="font-mono text-3xl font-semibold text-ink">
                {credibility.commodityVerdict.specificityScore}
                <span className="text-base text-faint">/100</span>
              </span>
              <p className="max-w-[52ch] text-[14px] leading-relaxed text-muted">
                {credibility.commodityVerdict.reasoning}
              </p>
            </div>
            {credibility.commodityVerdict.genericClaims.length > 0 && (
              <div className="mt-5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-critical">
                  Quoted from your site — any competitor could write these
                </p>
                <ul className="mt-2 space-y-1.5">
                  {credibility.commodityVerdict.genericClaims.map((q, i) => (
                    <li key={i} className="border-l-2 border-critical/40 pl-3 text-[14px] leading-relaxed text-ink">
                      &ldquo;{q}&rdquo;
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {credibility.commodityVerdict.firstHandClaims.length > 0 && (
              <div className="mt-5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-good">
                  Genuinely yours — do more of this
                </p>
                <ul className="mt-2 space-y-1.5">
                  {credibility.commodityVerdict.firstHandClaims.map((q, i) => (
                    <li key={i} className="border-l-2 border-good/40 pl-3 text-[14px] leading-relaxed text-ink">
                      &ldquo;{q}&rdquo;
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="mt-4 border-t border-rule pt-3 text-[12px] leading-relaxed text-faint">
              Quotes are verified against your page text before being shown — anything the model paraphrased rather than
              quoted is discarded, so nothing here is attributed to you that you did not write.
            </p>
          </Card>
        </div>
      )}

      {credibility.rewrites.length > 0 && (
        <div>
          <h3 className="text-[17px] font-semibold tracking-tight text-ink">Your weakest paragraphs, rewritten</h3>
          <p className="mt-1.5 max-w-[72ch] text-[14px] leading-relaxed text-muted">
            Copy the right-hand column over the left. Anything in [square brackets] is a real number or name only you
            can supply — the model is instructed never to invent one.
          </p>
          <div className="mt-4 space-y-4">
            {credibility.rewrites.map((r, i) => (
              <div key={i}>
                <EvidenceView
                  evidence={{
                    kind: 'compare',
                    label: `${new URL(r.pageUrl).pathname} — ${r.issues.join(', ')}`,
                    beforeLabel: 'Currently on your site',
                    before: r.original,
                    afterLabel: 'Rewritten',
                    after: r.rewrite,
                  }}
                />
                {r.technique && (
                  <p className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-muted">
                    <Chip tone="accent">Technique applied</Chip>
                    {r.technique}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {credibility.stuffing.detected && (
        <div className="rounded-lg border border-high/30 bg-high-soft px-4 py-3.5">
          <p className="text-[14px] font-medium text-ink">
            Keyword stuffing detected — {credibility.stuffing.penalty} points deducted
          </p>
          <p className="mt-1.5 max-w-[72ch] text-[14px] leading-relaxed text-muted">
            {credibility.stuffing.phrases
              .map((p) => `“${p.phrase}” ×${p.count} (${p.per1000Words}/1,000 words)`)
              .join(' · ')}
            . The study tested this tactic directly and found it flat to negative for AI citations — on Perplexity it did
            worse than changing nothing at all.
          </p>
        </div>
      )}
    </div>
  );
}
