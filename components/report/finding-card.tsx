import type { Finding } from '@/lib/geo/types';
import { Chip, CodeBlock, Disclosure, EvidenceView, SeverityBadge } from './ui';

const CHECK_LABEL: Record<Finding['check'], string> = {
  visibility: 'Check 1 · AI Answer Presence',
  crawlability: 'Check 2 · AI Crawlability',
  credibility: 'Check 3 · Citation-Worthiness',
};

export function FindingCard({ finding, rank }: { finding: Finding; rank?: number }) {
  return (
    <article className="rounded-xl border border-rule bg-raised">
      <header className="border-b border-rule px-5 py-4">
        <div className="flex flex-wrap items-center gap-2">
          {rank !== undefined && (
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-ink font-mono text-xs font-semibold text-paper">
              {rank}
            </span>
          )}
          <SeverityBadge severity={finding.severity} />
          <span className="text-[11px] font-medium uppercase tracking-wide text-faint">
            {CHECK_LABEL[finding.check]}
          </span>
        </div>
        <h3 className="mt-2.5 text-[19px] font-semibold leading-snug tracking-tight text-ink">{finding.title}</h3>
        <div className="mt-3 flex flex-wrap gap-2">
          <Chip>Impact {finding.impact}/5</Chip>
          <Chip>Effort {finding.effort}/5</Chip>
          {finding.fix && <Chip tone="accent">{finding.fix.timeEstimate}</Chip>}
          {finding.fix && <Chip>{finding.fix.whoDoesIt}</Chip>}
        </div>
      </header>

      <div className="space-y-5 px-5 py-5">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">What we found</p>
          <p className="mt-1.5 max-w-[72ch] text-[15px] leading-relaxed text-ink">{finding.whatWeFound}</p>
        </div>

        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Why it matters to you</p>
          <p className="mt-1.5 max-w-[72ch] text-[15px] leading-relaxed text-muted">{finding.whyItMatters}</p>
        </div>

        {finding.evidence.length > 0 && (
          <div>
            <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">
              The evidence
            </p>
            <div className="space-y-3">
              {finding.evidence.map((e, i) => (
                <EvidenceView key={i} evidence={e} />
              ))}
            </div>
          </div>
        )}

        {finding.fix && (
          <div className="rounded-lg border border-accent/25 bg-accent-soft/60 p-4">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-accent">The fix</p>
            <p className="mt-1.5 max-w-[72ch] text-[15px] font-medium leading-relaxed text-ink">
              {finding.fix.summary}
            </p>

            {finding.fix.steps && (
              <ol className="mt-3 space-y-1.5 text-[14px] leading-relaxed text-muted">
                {finding.fix.steps.map((step, i) => (
                  <li key={i} className="flex gap-2.5">
                    <span className="mt-0.5 font-mono text-[11px] text-faint">{i + 1}.</span>
                    <span className="min-w-0">{step}</span>
                  </li>
                ))}
              </ol>
            )}

            {finding.fix.copyPaste && finding.fix.copyPaste.length > 0 && (
              <div className="mt-4 space-y-3">
                {finding.fix.copyPaste.map((block, i) => (
                  <CodeBlock
                    key={i}
                    label={block.label}
                    content={block.content}
                    language={block.language}
                    needsOwnerInput={block.needsOwnerInput}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        <Disclosure summary={<span className="text-muted">Why this check is in the report</span>}>
          <p className="max-w-[72ch] text-[14px] leading-relaxed text-muted">{finding.basis}</p>
        </Disclosure>
      </div>
    </article>
  );
}
