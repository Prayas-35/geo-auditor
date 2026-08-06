import { notFound } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import { ReportView } from '@/components/report/report-view';
import { loadReport } from '@/lib/geo/store';

/** Reports are saved as JSON files, so a permalink is a file read. No database. */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const report = await loadReport(slug);
  if (!report) return { title: 'Report not found — GEO Auditor' };
  return {
    title: `${report.identity.name} — AI visibility ${report.score.overall}/100`,
    description: report.headline.verdict,
  };
}

export default async function ReportPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const report = await loadReport(slug);
  if (!report) notFound();

  return (
    <main className="flex-1">
      <div className="no-print mx-auto max-w-4xl px-5 pt-6 sm:px-8">
        <Link
          href="/"
          className="text-[13px] text-faint underline decoration-rule-strong underline-offset-2 hover:text-muted"
        >
          ← Audit another business
        </Link>
      </div>
      <ReportView report={report} />
    </main>
  );
}
