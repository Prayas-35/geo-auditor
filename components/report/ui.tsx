import type { ReactNode } from 'react';
import { CopyButton } from '@/components/copy-button';
import type { Evidence, Severity } from '@/lib/geo/types';

/* ------------------------------- severity --------------------------------- */

const SEVERITY_STYLE: Record<Severity, { label: string; className: string }> = {
  critical: { label: 'Critical', className: 'bg-critical-soft text-critical border-critical/30' },
  high: { label: 'High', className: 'bg-high-soft text-high border-high/30' },
  medium: { label: 'Medium', className: 'bg-medium-soft text-medium border-medium/30' },
  low: { label: 'Low', className: 'bg-low-soft text-low border-low/30' },
  good: { label: 'Working well', className: 'bg-good-soft text-good border-good/30' },
};

export function SeverityBadge({ severity }: { severity: Severity }) {
  const style = SEVERITY_STYLE[severity];
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${style.className}`}
    >
      {style.label}
    </span>
  );
}

export function Chip({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'accent' | 'warn' }) {
  const tones = {
    neutral: 'border-rule bg-sunken text-muted',
    accent: 'border-accent/30 bg-accent-soft text-accent',
    warn: 'border-high/30 bg-high-soft text-high',
  };
  return (
    <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>
      {children}
    </span>
  );
}

/* --------------------------------- layout --------------------------------- */

export function Section({
  id,
  eyebrow,
  title,
  lede,
  children,
}: {
  id?: string;
  eyebrow?: string;
  title: string;
  lede?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-8 border-t border-rule pt-10">
      {eyebrow && (
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">{eyebrow}</p>
      )}
      <h2 className="text-2xl font-semibold tracking-tight text-ink">{title}</h2>
      {lede && <div className="mt-3 max-w-[68ch] text-[15px] leading-relaxed text-muted">{lede}</div>}
      <div className="mt-7">{children}</div>
    </section>
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-xl border border-rule bg-raised ${className}`}>{children}</div>
  );
}

/**
 * A section that starts collapsed. Used for the three check sections, which carry
 * the full evidence and run to several screens each — the score and the fix list
 * are what a business owner reads first, and the working underneath should be
 * there when they want it rather than in the way while they don't.
 */
export function CollapsibleSection({
  id,
  eyebrow,
  title,
  badge,
  lede,
  children,
}: {
  id?: string;
  eyebrow: string;
  title: string;
  /** Short status shown on the collapsed row, e.g. the sub-score. */
  badge?: ReactNode;
  lede?: ReactNode;
  children: ReactNode;
}) {
  return (
    <details id={id} className="scroll-mt-8 border-t border-rule">
      <summary className="flex items-baseline justify-between gap-4 py-6 transition-colors hover:text-accent">
        <span className="min-w-0">
          <span className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">{eyebrow}</span>
          <span className="mt-1.5 block text-2xl font-semibold tracking-tight text-ink">{title}</span>
        </span>
        <span className="flex shrink-0 items-center gap-3">
          {badge}
          <span className="marker font-mono text-sm text-faint" aria-hidden />
        </span>
      </summary>
      <div className="pb-2">
        {lede && <div className="max-w-[68ch] text-[15px] leading-relaxed text-muted">{lede}</div>}
        <div className="mt-7">{children}</div>
      </div>
    </details>
  );
}

/* -------------------------------- meters ---------------------------------- */

function scoreTone(score: number): string {
  if (score >= 80) return 'var(--good)';
  if (score >= 60) return 'var(--accent)';
  if (score >= 40) return 'var(--medium)';
  if (score >= 20) return 'var(--high)';
  return 'var(--critical)';
}

export function ScoreBar({ score, weight }: { score: number; weight?: number }) {
  return (
    <div className="flex items-center gap-3">
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-sunken">
        <div
          className="h-full rounded-full"
          style={{ width: `${Math.max(1.5, score)}%`, background: scoreTone(score) }}
        />
      </div>
      <span className="w-16 shrink-0 text-right font-mono text-sm text-ink">
        {score}
        <span className="text-faint">/100</span>
      </span>
      {weight !== undefined && (
        <span className="w-12 shrink-0 text-right font-mono text-xs text-faint">×{Math.round(weight * 100)}%</span>
      )}
    </div>
  );
}

export function ScoreDial({ score, band }: { score: number; band: string }) {
  const radius = 62;
  const circumference = 2 * Math.PI * radius;
  const filled = (Math.max(0, Math.min(100, score)) / 100) * circumference;

  return (
    <div className="flex items-center gap-6">
      <svg width="150" height="150" viewBox="0 0 150 150" className="shrink-0" role="img" aria-label={`${score} out of 100`}>
        <circle cx="75" cy="75" r={radius} fill="none" stroke="var(--paper-sunken)" strokeWidth="11" />
        <circle
          cx="75"
          cy="75"
          r={radius}
          fill="none"
          stroke={scoreTone(score)}
          strokeWidth="11"
          strokeLinecap="round"
          strokeDasharray={`${filled} ${circumference}`}
          transform="rotate(-90 75 75)"
        />
        <text
          x="75"
          y="72"
          textAnchor="middle"
          dominantBaseline="middle"
          className="fill-ink"
          style={{ fontSize: 40, fontWeight: 650, letterSpacing: '-0.02em' }}
        >
          {score}
        </text>
        <text x="75" y="98" textAnchor="middle" className="fill-faint" style={{ fontSize: 12 }}>
          out of 100
        </text>
      </svg>
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">AI visibility</p>
        <p className="mt-1 text-3xl font-semibold tracking-tight" style={{ color: scoreTone(score) }}>
          {band}
        </p>
      </div>
    </div>
  );
}

/* -------------------------------- evidence -------------------------------- */

export function CodeBlock({
  label,
  content,
  language,
  needsOwnerInput,
}: {
  label: string;
  content: string;
  language?: string;
  needsOwnerInput?: boolean;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-rule">
      <div className="flex items-center justify-between gap-3 border-b border-rule bg-sunken px-3 py-2">
        <p className="text-xs font-medium text-muted">
          {label}
          {language && <span className="ml-2 font-mono text-[10px] uppercase text-faint">{language}</span>}
        </p>
        <CopyButton text={content} />
      </div>
      {needsOwnerInput && (
        <p className="border-b border-rule bg-medium-soft px-3 py-1.5 text-[11px] font-medium text-medium">
          Anything in [square brackets] is a real figure or name only you can supply. Do not publish it as-is.
        </p>
      )}
      <pre className="bg-code px-3 py-3 font-mono text-[12.5px] leading-relaxed text-ink">
        <code>{content}</code>
      </pre>
    </div>
  );
}

export function EvidenceView({ evidence }: { evidence: Evidence }) {
  switch (evidence.kind) {
    case 'text':
      return (
        <div className="rounded-lg border border-rule bg-sunken px-4 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">{evidence.label}</p>
          <p className="mt-1.5 text-[14px] leading-relaxed text-muted">{evidence.value}</p>
        </div>
      );

    case 'code':
      return <CodeBlock label={evidence.label} content={evidence.value} language={evidence.language} />;

    case 'quote':
      return (
        <figure className="rounded-lg border border-rule bg-sunken px-4 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">{evidence.label}</p>
          <blockquote className="mt-2 border-l-2 border-rule-strong pl-3 text-[14px] leading-relaxed whitespace-pre-line text-ink">
            {evidence.value}
          </blockquote>
          {evidence.source && (
            <figcaption className="mt-2 font-mono text-[11px] text-faint">Source: {evidence.source}</figcaption>
          )}
        </figure>
      );

    case 'table':
      return (
        <div className="overflow-hidden rounded-lg border border-rule">
          <p className="border-b border-rule bg-sunken px-3 py-2 text-xs font-medium text-muted">{evidence.label}</p>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-rule">
                  {evidence.columns.map((c) => (
                    <th key={c} className="px-3 py-2 font-semibold text-ink whitespace-nowrap">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {evidence.rows.map((row, i) => (
                  <tr key={i} className="border-b border-rule/60 last:border-0 align-top">
                    {row.map((cell, j) => (
                      <td key={j} className="px-3 py-2 leading-relaxed text-muted">
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );

    case 'compare':
      return (
        <div className="overflow-hidden rounded-lg border border-rule">
          <p className="border-b border-rule bg-sunken px-3 py-2 text-xs font-medium text-muted">{evidence.label}</p>
          <div className="grid gap-0 md:grid-cols-2">
            <div className="border-b border-rule p-3 md:border-b-0 md:border-r">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-critical">
                {evidence.beforeLabel}
              </p>
              <p className="font-mono text-[12.5px] leading-relaxed whitespace-pre-line text-muted">
                {evidence.before}
              </p>
            </div>
            <div className="p-3">
              <div className="mb-2 flex items-start justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-good">{evidence.afterLabel}</p>
                <CopyButton text={evidence.after} />
              </div>
              <p className="font-mono text-[12.5px] leading-relaxed whitespace-pre-line text-ink">{evidence.after}</p>
            </div>
          </div>
        </div>
      );
  }
}

/* ------------------------------- disclosure ------------------------------- */

export function Disclosure({
  summary,
  children,
  defaultOpen = false,
}: {
  summary: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  return (
    <details open={defaultOpen} className="group rounded-lg border border-rule bg-raised">
      <summary className="flex items-center justify-between gap-3 px-4 py-3 text-sm font-medium text-ink">
        <span className="min-w-0">{summary}</span>
        <span className="marker shrink-0 font-mono text-xs" aria-hidden />
      </summary>
      <div className="border-t border-rule px-4 py-4">{children}</div>
    </details>
  );
}
