'use client';

import { useRef, useState } from 'react';
import { ReportView } from '@/components/report/report-view';
import type { AuditReport, ProgressEvent } from '@/lib/geo/types';

const PHASES: { id: string; label: string }[] = [
  { id: 'fetch', label: 'Reading the website' },
  { id: 'identity', label: 'Working out what the business does' },
  { id: 'crawlability', label: 'Checking whether AI crawlers can read you' },
  { id: 'credibility', label: 'Scoring how quotable your writing is' },
  { id: 'visibility', label: 'Asking live AI engines about the business' },
  { id: 'score', label: 'Scoring and prioritising the fixes' },
];

type PhaseState = Record<string, { status: 'start' | 'done' | 'warn'; detail?: string }>;

export function AuditRunner() {
  const [url, setUrl] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [businessName, setBusinessName] = useState('');
  const [whatTheyDo, setWhatTheyDo] = useState('');
  const [city, setCity] = useState('');

  const [running, setRunning] = useState(false);
  const [phases, setPhases] = useState<PhaseState>({});
  const [logs, setLogs] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<AuditReport | null>(null);
  const logRef = useRef<HTMLDivElement>(null);

  async function run(event: React.FormEvent) {
    event.preventDefault();
    if (!url.trim() || running) return;

    setRunning(true);
    setError(null);
    setReport(null);
    setPhases({});
    setLogs([]);

    try {
      const res = await fetch('/api/audit', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          url,
          businessName: businessName.trim() || undefined,
          whatTheyDo: whatTheyDo.trim() || undefined,
          city: city.trim() || undefined,
        }),
      });

      if (!res.ok || !res.body) {
        const body = await res.text();
        throw new Error(body || `The server responded with ${res.status}.`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          if (!line.trim()) continue;
          let event: ProgressEvent;
          try {
            event = JSON.parse(line) as ProgressEvent;
          } catch {
            continue;
          }
          if (event.type === 'phase') {
            setPhases((prev) => ({ ...prev, [event.id]: { status: event.status, detail: event.detail } }));
          } else if (event.type === 'log') {
            setLogs((prev) => [...prev.slice(-60), event.message]);
            requestAnimationFrame(() => logRef.current?.scrollTo({ top: logRef.current.scrollHeight }));
          } else if (event.type === 'done') {
            setReport(event.report);
          } else if (event.type === 'error') {
            setError(event.message);
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  }

  return (
    <>
      <div className="mx-auto max-w-2xl px-5 sm:px-8">
        <form onSubmit={run} className="mt-10">
          <label htmlFor="url" className="block text-[13px] font-medium text-muted">
            The business&rsquo;s website
          </label>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <input
              id="url"
              name="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="example.co.uk"
              autoComplete="url"
              spellCheck={false}
              disabled={running}
              className="min-w-0 flex-1 rounded-lg border border-rule bg-raised px-3.5 py-3 font-mono text-[15px] text-ink outline-none placeholder:text-faint focus:border-accent disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={running || !url.trim()}
              className="shrink-0 rounded-lg bg-ink px-5 py-3 text-[15px] font-semibold text-paper transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {running ? 'Auditing…' : 'Run the audit'}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowAdvanced((s) => !s)}
            className="mt-3 text-[13px] text-faint underline decoration-rule-strong underline-offset-2 hover:text-muted"
          >
            {showAdvanced ? 'Hide' : 'Optional:'} tell us about the business instead of letting us guess
          </button>

          {showAdvanced && (
            <div className="mt-3 grid gap-3 rounded-lg border border-rule bg-raised p-4 sm:grid-cols-3">
              <Field label="Business name" value={businessName} onChange={setBusinessName} placeholder="Acme Plumbing" disabled={running} />
              <Field label="What they do" value={whatTheyDo} onChange={setWhatTheyDo} placeholder="emergency plumber" disabled={running} />
              <Field label="Town or city" value={city} onChange={setCity} placeholder="Leeds" disabled={running} />
              <p className="text-[12px] leading-relaxed text-faint sm:col-span-3">
                These build the questions we put to the AI engines. Leave them blank and we work them out from the site
                itself — the report shows which source each one came from either way.
              </p>
            </div>
          )}
        </form>

        {(running || logs.length > 0 || error) && !report && (
          <div className="mt-8 rounded-xl border border-rule bg-raised p-5">
            <ol className="space-y-2.5">
              {PHASES.map((phase) => {
                const state = phases[phase.id];
                const status = state?.status;
                return (
                  <li key={phase.id} className="flex items-start gap-3 text-[14px]">
                    <span className="mt-0.5 w-4 shrink-0 text-center font-mono text-[12px]">
                      {status === 'done' ? (
                        <span className="text-good">✓</span>
                      ) : status === 'warn' ? (
                        <span className="text-high">!</span>
                      ) : status === 'start' ? (
                        <span className="text-accent">●</span>
                      ) : (
                        <span className="text-faint">·</span>
                      )}
                    </span>
                    <span className="min-w-0">
                      <span className={status ? 'text-ink' : 'text-faint'}>{phase.label}</span>
                      {state?.detail && <span className="ml-2 text-muted">— {state.detail}</span>}
                    </span>
                  </li>
                );
              })}
            </ol>

            {logs.length > 0 && (
              <div
                ref={logRef}
                className="mt-4 max-h-40 overflow-y-auto rounded-lg border border-rule bg-code px-3 py-2.5 font-mono text-[11.5px] leading-relaxed text-muted"
              >
                {logs.map((l, i) => (
                  <p key={i} className="break-words">
                    {l}
                  </p>
                ))}
              </div>
            )}

            {error && (
              <div className="mt-4 rounded-lg border border-critical/30 bg-critical-soft px-4 py-3">
                <p className="text-[14px] font-medium text-critical">The audit could not finish</p>
                <p className="mt-1 text-[13.5px] leading-relaxed text-muted">{error}</p>
              </div>
            )}
          </div>
        )}
      </div>

      {report && (
        <>
          <div className="no-print mx-auto mt-8 max-w-4xl px-5 sm:px-8">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-good/30 bg-good-soft px-4 py-3">
              <p className="text-[14px] text-ink">
                Audit finished in {Math.round(report.durationMs / 1000)}s. This report is saved — the link keeps working.
              </p>
              <div className="flex gap-2">
                <a
                  href={`/report/${report.slug}`}
                  className="rounded-md border border-rule bg-raised px-3 py-1.5 text-[13px] font-medium text-ink hover:border-rule-strong"
                >
                  Permanent link
                </a>
                <a
                  href={`/api/report/${report.slug}`}
                  className="rounded-md border border-rule bg-raised px-3 py-1.5 text-[13px] font-medium text-muted hover:border-rule-strong hover:text-ink"
                >
                  Raw JSON
                </a>
              </div>
            </div>
          </div>
          <ReportView report={report} />
        </>
      )}
    </>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  disabled: boolean;
}) {
  return (
    <label className="block">
      <span className="block text-[12px] font-medium text-muted">{label}</span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        disabled={disabled}
        className="mt-1 w-full rounded-md border border-rule bg-paper px-2.5 py-2 text-[14px] text-ink outline-none placeholder:text-faint focus:border-accent disabled:opacity-60"
      />
    </label>
  );
}
