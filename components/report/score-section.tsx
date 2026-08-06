import type { ScoreBreakdown, ScoreComponent } from '@/lib/geo/types';
import { Card, ScoreBar, ScoreDial } from './ui';

/**
 * The "no magic 73/100" section. Every level of the score prints the arithmetic
 * that produced it, all the way down to individual queries and robots.txt lines.
 */
export function ScoreSection({ score }: { score: ScoreBreakdown }) {
  return (
    <div className="space-y-6">
      <Card className="p-6">
        <div className="flex flex-col gap-8 md:flex-row md:items-center md:justify-between">
          <ScoreDial score={score.overall} band={score.band.label} />
          <p className="max-w-[38ch] text-[15px] leading-relaxed text-muted">{score.band.description}</p>
        </div>

        <div className="mt-7 border-t border-rule pt-5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">How this number was reached</p>
          <p className="mt-2 font-mono text-[13px] leading-relaxed text-ink">{score.formula}</p>
          {score.renormalisedNote && (
            <p className="mt-3 max-w-[74ch] text-[13px] leading-relaxed text-muted">{score.renormalisedNote}</p>
          )}
        </div>

        {score.caps.length > 0 && (
          <div className="mt-5 space-y-2 rounded-lg border border-critical/30 bg-critical-soft p-4">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-critical">
              Score capped — one part of this is a gate, not a gradient
            </p>
            {score.caps.map((cap, i) => (
              <p key={i} className="text-[14px] leading-relaxed text-ink">
                <span className="font-mono font-semibold">Max {cap.capValue}/100.</span> {cap.reason}
              </p>
            ))}
            <p className="pt-1 text-[13px] leading-relaxed text-muted">
              An average would hide this. However good the rest of the site is, an engine that cannot fetch your pages
              cannot cite them, so the total is held down until that is fixed.
            </p>
          </div>
        )}
      </Card>

      <div className="space-y-4">
        {score.components.map((component) => (
          <ComponentCard key={component.id} component={component} />
        ))}
      </div>
    </div>
  );
}

function ComponentCard({ component }: { component: ScoreComponent }) {
  const unavailable = component.unavailable;

  return (
    <Card className="overflow-hidden">
      <div className="border-b border-rule px-5 py-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-[17px] font-semibold tracking-tight text-ink">{component.label}</h3>
          <span className="font-mono text-xs text-faint">
            {unavailable ? 'excluded from the score' : `${Math.round(component.weight * 100)}% of the total`}
          </span>
        </div>
        <p className="mt-1.5 max-w-[70ch] text-[14px] leading-relaxed text-muted">{component.detail}</p>
        <div className="mt-3.5">
          {unavailable ? (
            <p className="rounded-md border border-medium/30 bg-medium-soft px-3 py-2 text-[13px] leading-relaxed text-medium">
              Not measured. {unavailable.reason} Its weight was redistributed rather than scored as zero.
            </p>
          ) : (
            <ScoreBar score={component.score} weight={component.weight} />
          )}
        </div>
      </div>

      {!unavailable && (
        <div className="bg-sunken/50 px-5 py-3">
          <p className="font-mono text-[12px] leading-relaxed text-muted">{component.math}</p>
        </div>
      )}

      {component.subComponents && component.subComponents.length > 0 && (
        <div className="divide-y divide-rule/70">
          {component.subComponents.map((sub) => (
            <div key={sub.id} className="px-5 py-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-[14px] font-medium text-ink">{sub.label}</p>
                <span className="font-mono text-[11px] text-faint">
                  {sub.unavailable ? 'not measured' : `weight ${sub.weight}`}
                </span>
              </div>
              {sub.detail && <p className="mt-1 max-w-[70ch] text-[13px] leading-relaxed text-faint">{sub.detail}</p>}
              <div className="mt-2.5">
                {sub.unavailable ? (
                  <p className="text-[13px] text-medium">{sub.unavailable.reason}</p>
                ) : (
                  <ScoreBar score={sub.score} />
                )}
              </div>
              <p className="mt-2 font-mono text-[11.5px] leading-relaxed text-muted">{sub.math}</p>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
