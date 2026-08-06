import type { AuditReport } from '@/lib/geo/types';
import { CrawlabilitySection, CredibilitySection, VisibilitySection } from './check-sections';
import { FindingCard } from './finding-card';
import { ScoreSection } from './score-section';
import { Card, Chip, CollapsibleSection, Disclosure, Section } from './ui';

export function ReportView({ report }: { report: AuditReport }) {
  const good = report.findings.filter((f) => f.severity === 'good');

  return (
    <div className="mx-auto max-w-4xl px-5 pb-24 sm:px-8">
      <Masthead report={report} />

      {/* ------------------------------ the punch ------------------------------ */}
      <section className="mt-10">
        <Card className="border-rule-strong p-6 sm:p-8">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">In one sentence</p>
          <p className="mt-3 max-w-[46ch] text-[26px] font-semibold leading-tight tracking-tight text-ink sm:text-[30px]">
            {report.headline.verdict}
          </p>
          <ul className="mt-6 space-y-3 border-t border-rule pt-5">
            {report.headline.bullets.map((b, i) => (
              <li key={i} className="flex gap-3 text-[15px] leading-relaxed text-muted">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-rule-strong" />
                <span className="min-w-0 max-w-[70ch]">{b}</span>
              </li>
            ))}
          </ul>
        </Card>
      </section>

      <div className="mt-12 space-y-12">
        {/* ------------------------------- score ------------------------------ */}
        <Section
          id="score"
          eyebrow="The number"
          title="Your AI visibility score"
          lede={
            <>
              Three checks, weighted. Expand any row to see the exact arithmetic — including the individual questions,
              robots.txt lines and page word counts each number came from. If you disagree with a weight, the reasoning
              for it is printed next to it.
            </>
          }
        >
          <ScoreSection score={report.score} />
        </Section>

        {/* ----------------------------- priorities --------------------------- */}
        <Section
          id="fixes"
          eyebrow="Monday morning"
          title="What to fix, in order"
          lede={
            <>
              Ordered by impact divided by effort — most gain per hour of work — but anything critical comes first even
              when a smaller job is cheaper, because a blocker makes every other fix pointless. Each item says who does
              it and roughly how long it takes. Items marked{' '}
              <strong className="font-semibold text-ink">You, today</strong> need no developer.
            </>
          }
        >
          <div className="space-y-4">
            {report.priorities.length === 0 ? (
              <Card className="p-5">
                <p className="text-[15px] text-muted">
                  No fixes were generated, which happens when every check passed or when the checks that would produce
                  fixes could not run. See the limitations at the foot of this report.
                </p>
              </Card>
            ) : (
              <>
                <div className="overflow-hidden rounded-xl border border-rule">
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-[13px]">
                      <thead>
                        <tr className="border-b border-rule bg-sunken">
                          <th className="px-4 py-2.5 font-semibold text-ink">#</th>
                          <th className="px-4 py-2.5 font-semibold text-ink">Fix</th>
                          <th className="px-4 py-2.5 font-semibold text-ink whitespace-nowrap">Impact</th>
                          <th className="px-4 py-2.5 font-semibold text-ink whitespace-nowrap">Effort</th>
                          <th className="px-4 py-2.5 font-semibold text-ink whitespace-nowrap">Score</th>
                          <th className="px-4 py-2.5 font-semibold text-ink whitespace-nowrap">Who</th>
                          <th className="px-4 py-2.5 font-semibold text-ink whitespace-nowrap">Time</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.priorities.map((p) => (
                          <tr key={p.finding.id} className="border-b border-rule/60 last:border-0">
                            <td className="px-4 py-2.5 font-mono text-faint">{p.rank}</td>
                            <td className="px-4 py-2.5 text-ink">{p.finding.title}</td>
                            <td className="px-4 py-2.5 font-mono text-muted">{p.finding.impact}/5</td>
                            <td className="px-4 py-2.5 font-mono text-muted">{p.finding.effort}/5</td>
                            <td className="px-4 py-2.5 font-mono font-semibold text-ink">{p.ratio}</td>
                            <td className="px-4 py-2.5 text-muted whitespace-nowrap">{p.finding.fix?.whoDoesIt}</td>
                            <td className="px-4 py-2.5 text-muted whitespace-nowrap">{p.finding.fix?.timeEstimate}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
                <p className="text-[13px] leading-relaxed text-faint">
                  Score = impact ÷ effort. Both are on a 1-5 scale: impact 5 means it unblocks AI visibility outright,
                  effort 1 means minutes rather than a project.
                </p>
                <div className="space-y-5 pt-2">
                  {report.priorities.map((p) => (
                    <FindingCard key={p.finding.id} finding={p.finding} rank={p.rank} />
                  ))}
                </div>
              </>
            )}
          </div>
        </Section>

        {/* --------------------------- what's working -------------------------- */}
        {good.length > 0 && (
          <Section
            eyebrow="Don't break these"
            title="What is already working"
            lede="Worth knowing before your next redesign — these are the things most sites get wrong and yours does not."
          >
            <div className="space-y-4">
              {good.map((f) => (
                <FindingCard key={f.id} finding={f} />
              ))}
            </div>
          </Section>
        )}

        {/* --------------------- the three checks, collapsed ------------------- */}
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">The working</p>
          <p className="mt-2 max-w-[68ch] text-[15px] leading-relaxed text-muted">
            Everything above comes from these three checks. Open any of them for the full evidence — the questions and
            answers word for word, the crawler-by-crawler results, and the writing scored line by line.
          </p>
        </div>

        <CollapsibleSection
          id="check-1"
          eyebrow="Check 1 of 3 · the observation"
          title="AI Answer Presence"
          badge={<CheckScore score={report.score} id="visibility" />}
          lede={
            <>
              We asked live AI engines the questions your customers actually ask, and recorded which pages each one
              retrieved to build its answer. This is the only check here that measures the outcome rather than a cause —
              the other two explain it.
            </>
          }
        >
          <VisibilitySection visibility={report.visibility} targetDomain={report.target.domain} />
        </CollapsibleSection>

        <CollapsibleSection
          id="check-2"
          eyebrow="Check 2 of 3 · the gate"
          title="AI Crawlability"
          badge={<CheckScore score={report.score} id="crawlability" />}
          lede="Whether each AI engine can physically fetch and read your pages. Nothing in Check 3 can help if this one fails."
        >
          <CrawlabilitySection crawlability={report.crawlability} />
        </CollapsibleSection>

        <CollapsibleSection
          id="check-3"
          eyebrow="Check 3 of 3 · the lever"
          title="Citation-Worthiness"
          badge={<CheckScore score={report.score} id="credibility" />}
          lede="Once an engine has read your page, why it would quote you rather than the next result."
        >
          <CredibilitySection credibility={report.credibility} />
        </CollapsibleSection>

        {/* ------------------------------ honesty ----------------------------- */}
        <Section
          id="limits"
          eyebrow="Read this too"
          title="What this report cannot tell you"
          lede="Every audit tool has blind spots. Here are ours, stated plainly, because a confident report about something we did not measure would be worse than useless."
        >
          <div className="space-y-3">
            <ol className="space-y-3">
              {report.limitations.map((l, i) => (
                <li key={i} className="flex gap-3 rounded-lg border border-rule bg-raised px-4 py-3">
                  <span className="mt-0.5 shrink-0 font-mono text-[11px] text-faint">{i + 1}.</span>
                  <span className="min-w-0 max-w-[74ch] text-[14px] leading-relaxed text-muted">{l}</span>
                </li>
              ))}
            </ol>

            {report.runWarnings.length > 0 && (
              <Disclosure
                summary={
                  <span className="text-muted">
                    {report.runWarnings.length} thing(s) went wrong during this run — shown, not swallowed
                  </span>
                }
              >
                <ul className="space-y-2">
                  {report.runWarnings.map((w, i) => (
                    <li key={i} className="text-[13.5px] leading-relaxed text-muted">
                      {w}
                    </li>
                  ))}
                </ul>
              </Disclosure>
            )}

            <Disclosure summary={<span className="text-muted">llms.txt — checked, deliberately not scored</span>}>
              <p className="max-w-[74ch] text-[14px] leading-relaxed text-muted">
                {report.crawlability.llmsTxt.present
                  ? `You have an llms.txt file at ${report.crawlability.llmsTxt.url}.`
                  : `You do not have an llms.txt file (${report.crawlability.llmsTxt.url} returned ${report.crawlability.llmsTxt.status ?? 'no response'}).`}{' '}
                Either way it does not affect your score. llms.txt is a proposed convention for giving AI crawlers a
                summary of your site, and a lot of &ldquo;AI SEO&rdquo; advice recommends it — but Google states
                explicitly that Google Search ignores it, and no other major engine has confirmed using it. Adding one is
                harmless; being told it will make you visible in AI search is not supported by anything either engine
                operator has published. We check it so you can see it was considered.
              </p>
            </Disclosure>

            <Disclosure summary={<span className="text-muted">How the business details were worked out</span>}>
              <p className="mb-3 max-w-[74ch] text-[14px] leading-relaxed text-muted">
                The questions in Check 1 are built from these. If any of them is wrong, the questions were wrong too —
                re-run the audit and type the correct values into the optional fields on the form.
              </p>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-[13px]">
                  <tbody>
                    {[
                      ['Business name', report.identity.name, report.identity.provenance.name],
                      ['Category', report.identity.category || '(not determined)', report.identity.provenance.category],
                      ['Location', report.identity.location || '(none — treated as non-local)', report.identity.provenance.location],
                      ['Serves a local area', report.identity.isLocal ? 'Yes' : 'No', report.identity.provenance.isLocal],
                      ['Summary', report.identity.summary, report.identity.provenance.summary],
                    ].map(([label, value, source]) => (
                      <tr key={label} className="border-b border-rule/60 align-top last:border-0">
                        <td className="py-2 pr-4 font-medium text-ink whitespace-nowrap">{label}</td>
                        <td className="py-2 pr-4 text-ink">{value}</td>
                        <td className="py-2 text-faint">from {source}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Disclosure>

            <Disclosure summary={<span className="text-muted">What produced this report, and what is real</span>}>
              <div className="space-y-3">
                {report.providers.map((p) => (
                  <div key={p.name} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <Chip tone={p.live ? 'accent' : 'warn'}>{p.live ? 'Live' : 'Not used on this run'}</Chip>
                    <span className="text-[14px] font-medium text-ink">{p.name}</span>
                    <span className="font-mono text-[12px] text-faint">{p.model}</span>
                    <span className="w-full text-[13px] leading-relaxed text-muted">{p.usedFor}</span>
                  </div>
                ))}
                <p className="border-t border-rule pt-3 text-[13px] leading-relaxed text-muted">
                  Nothing in this report is simulated. Every score comes from a live fetch of your site or a live engine
                  query made during this run; anything that could not be measured says so and is excluded from the
                  score. The only hand-entered content is the ChatGPT/Claude/Perplexity spot-check table, which is
                  labelled as hand-recorded wherever it appears.
                </p>
              </div>
            </Disclosure>

            <Disclosure summary={<span className="text-muted">Sources behind the checks</span>}>
              <ul className="space-y-2.5 text-[14px] leading-relaxed text-muted">
                <li>
                  Google Search Central,{' '}
                  <a
                    className="underline decoration-rule-strong underline-offset-2 hover:decoration-ink"
                    href="https://developers.google.com/search/docs/appearance/ai-features"
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    &ldquo;Optimizing your website for generative AI features on Google Search&rdquo;
                  </a>{' '}
                  — the source for treating AI Overviews as an index-eligibility question, and for not scoring llms.txt
                  or content &ldquo;chunking&rdquo;.
                </li>
                <li>
                  Aggarwal, Murahari, Rajpurohit, Kalyan, Narasimhan, Deshpande,{' '}
                  <a
                    className="underline decoration-rule-strong underline-offset-2 hover:decoration-ink"
                    href="https://arxiv.org/abs/2311.09735"
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    &ldquo;GEO: Generative Engine Optimization&rdquo;
                  </a>{' '}
                  (KDD 2024) — the controlled study of 10,000 queries behind every weight in Check 3.
                </li>
                <li>
                  Crawler names, purposes and user-agent strings come from the operators&rsquo; own published crawler
                  documentation (OpenAI, Anthropic, Perplexity, Google).
                </li>
              </ul>
            </Disclosure>
          </div>
        </Section>
      </div>
    </div>
  );
}

/** The sub-score for a check, shown on its collapsed accordion row. */
function CheckScore({ score, id }: { score: AuditReport['score']; id: string }) {
  const component = score.components.find((c) => c.id === id);
  if (!component) return null;
  if (component.unavailable?.excludedFromScore) {
    return <span className="font-mono text-[12px] text-medium">not measured</span>;
  }
  return (
    <span className="font-mono text-sm text-ink">
      {component.score}
      <span className="text-faint">/100</span>
    </span>
  );
}

function Masthead({ report }: { report: AuditReport }) {
  const date = new Date(report.generatedAt);
  return (
    <header className="border-b border-rule pb-7 pt-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">
            AI Search Visibility Audit
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink sm:text-4xl">{report.identity.name}</h1>
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px] text-muted">
            <a
              href={report.target.url}
              target="_blank"
              rel="noreferrer noopener"
              className="font-mono underline decoration-rule-strong underline-offset-2 hover:decoration-ink"
            >
              {report.target.domain}
            </a>
            {report.identity.category && <span>{report.identity.category}</span>}
            {report.identity.location && <span>{report.identity.location}</span>}
          </p>
        </div>
        <div className="text-right text-[12px] text-faint">
          <p className="font-mono">
            {date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}
          </p>
          <p className="font-mono">
            {date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} · took{' '}
            {Math.round(report.durationMs / 1000)}s
          </p>
          <div className="no-print mt-3 flex justify-end gap-2">
            <a
              href={`/api/report/${report.slug}`}
              className="rounded-md border border-rule px-2.5 py-1 font-sans text-xs font-medium text-muted transition-colors hover:border-rule-strong hover:text-ink"
            >
              Raw JSON
            </a>
          </div>
        </div>
      </div>
    </header>
  );
}
