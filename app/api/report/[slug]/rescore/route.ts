import { buildLimitations } from '@/lib/geo/audit';
import { buildFindings, buildHeadline, prioritise } from '@/lib/geo/findings';
import { buildScore } from '@/lib/geo/scoring';
import { loadReport, saveReport } from '@/lib/geo/store';

export const runtime = 'nodejs';

/**
 * Re-derive the score, findings and priorities of a saved audit from the raw
 * observations already stored in it.
 *
 * A report keeps everything the checks actually saw — every engine answer and its
 * sources, the robots.txt body, the per-bot probe results, the render diff, the
 * content signals. Scoring and finding generation are pure functions of that
 * data. So when a weight is retuned or a finding is reworded, past audits can be
 * brought up to date without paying to query the AI engines again.
 *
 * Deliberately does NOT re-fetch the site or re-run any engine: the observations
 * are a record of a moment, and silently refreshing them would misdate the
 * evidence. `generatedAt` is therefore left untouched.
 */
export async function POST(_request: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const report = await loadReport(slug);
  if (!report) return Response.json({ error: 'No report with that id.' }, { status: 404 });

  const before = {
    score: report.score.overall,
    findings: report.findings.length,
    titles: report.findings.map((f) => f.title),
  };

  report.score = buildScore({
    visibility: report.visibility,
    crawlability: report.crawlability,
    credibility: report.credibility,
  });
  report.findings = buildFindings({
    target: { url: report.target.url, domain: report.target.domain },
    identity: report.identity,
    visibility: report.visibility,
    crawlability: report.crawlability,
    credibility: report.credibility,
  });
  report.priorities = prioritise(report.findings);
  report.limitations = buildLimitations({
    visibility: report.visibility,
    crawlability: report.crawlability,
    pageCount: report.credibility.pagesAnalysed.length,
    // Recorded at audit time as a warning rather than a field; recovering it here
    // keeps the stored schema unchanged.
    rawUsable: !report.runWarnings.some((w) => w.includes('plain HTTP request for the homepage returned')),
  });
  report.headline = buildHeadline({
    identity: report.identity,
    visibility: report.visibility,
    crawlability: report.crawlability,
    credibility: report.credibility,
    findings: report.findings,
    overall: report.score.overall,
  });

  await saveReport(report);

  return Response.json({
    slug,
    rescoredAt: new Date().toISOString(),
    note: 'Re-derived from the stored observations. The site was not re-fetched and no AI engine was re-queried, so generatedAt still refers to when the evidence was gathered.',
    before,
    after: {
      score: report.score.overall,
      findings: report.findings.length,
      titles: report.findings.map((f) => f.title),
    },
  });
}
