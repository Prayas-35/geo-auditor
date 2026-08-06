import { AuditRunner } from '@/components/audit-runner';
import { listReports } from '@/lib/geo/store';
import { ENGINES } from '@/lib/geo/providers/engines';
import { groqConfigured } from '@/lib/geo/providers/groq';

// The saved-reports list is read from disk on each request. Without this the page
// prerenders at build time and the list is frozen at whatever existed then.
export const dynamic = 'force-dynamic';

export default async function Home() {
  const reports = await listReports();
  const missingKeys = [
    ENGINES.every((e) => !e.configured()) && 'an AI engine key (GEMINI_API_KEY or GROQ_API_KEY)',
    !groqConfigured() && 'GROQ_API_KEY',
  ].filter(Boolean) as string[];

  return (
    <main className="flex-1">
      <div className="mx-auto max-w-2xl px-5 pt-16 sm:px-8">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">GEO Auditor</p>
        <h1 className="mt-3 text-[34px] font-semibold leading-[1.15] tracking-tight text-ink sm:text-[42px]">
          You rank on Google. Are you inside the AI answer?
        </h1>
        <p className="mt-5 max-w-[60ch] text-[16px] leading-relaxed text-muted">
          When a customer asks ChatGPT, Claude, Perplexity or Google&rsquo;s AI for a recommendation, the engine picks a
          handful of pages and writes an answer from them. You are either one of those pages or you are not in the
          conversation. This finds out which, shows you the evidence, and hands you the fixes.
        </p>
        <ul className="mt-6 space-y-2 text-[14px] leading-relaxed text-muted">
          {[
            'Real questions put to a live search-grounded AI engine, with the sources it retrieved.',
            'Whether each AI crawler can actually fetch your site — including firewall blocks robots.txt cannot show you.',
            'Why an engine would quote you instead of a competitor, scored against a controlled study of 10,000 queries.',
          ].map((line) => (
            <li key={line} className="flex gap-3">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-rule-strong" />
              <span className="min-w-0">{line}</span>
            </li>
          ))}
        </ul>

        {missingKeys.length > 0 && (
          <div className="mt-7 rounded-lg border border-medium/30 bg-medium-soft px-4 py-3">
            <p className="text-[13.5px] font-medium text-medium">
              {missingKeys.join(' and ')} {missingKeys.length === 1 ? 'is' : 'are'} not set
            </p>
            <p className="mt-1 text-[13px] leading-relaxed text-muted">
              The audit will still run, and every check that depends on a missing key will be reported as unmeasured
              rather than guessed at. Add the keys to <code className="font-mono">.env.local</code> for a full report.
            </p>
          </div>
        )}
      </div>

      <AuditRunner />

      {reports.length > 0 && (
        <div className="mx-auto mt-16 max-w-2xl px-5 pb-20 sm:px-8">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">Earlier audits</h2>
          <ul className="mt-3 divide-y divide-rule rounded-xl border border-rule bg-raised">
            {reports.slice(0, 12).map((r) => (
              <li key={r.slug}>
                <a href={`/report/${r.slug}`} className="flex items-center gap-4 px-4 py-3 hover:bg-sunken">
                  <span className="w-10 shrink-0 font-mono text-[15px] font-semibold text-ink">{r.score}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] text-ink">{r.name}</span>
                    <span className="block truncate font-mono text-[12px] text-faint">{r.domain}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-faint">
                    {new Date(r.generatedAt).toLocaleDateString('en-GB')}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </main>
  );
}
