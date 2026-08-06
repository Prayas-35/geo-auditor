/**
 * Report persistence — plain JSON files in ./reports.
 *
 * No database: an audit is a single run with no relationships to model and no
 * queries to answer beyond "show me that one again". Files also make the three
 * submitted example reports a committable artefact rather than a screenshot.
 */

import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AuditReport } from './types';

const REPORTS_DIR = path.join(process.cwd(), 'reports');

export async function saveReport(report: AuditReport): Promise<string> {
  await mkdir(REPORTS_DIR, { recursive: true });
  const file = path.join(REPORTS_DIR, `${report.slug}.json`);
  await writeFile(file, JSON.stringify(report, null, 2), 'utf8');
  return file;
}

export async function loadReport(slug: string): Promise<AuditReport | null> {
  // Slugs come from the URL, so keep them to the shape saveReport produces.
  if (!/^[a-z0-9-]+$/i.test(slug)) return null;
  try {
    const raw = await readFile(path.join(REPORTS_DIR, `${slug}.json`), 'utf8');
    return JSON.parse(raw) as AuditReport;
  } catch {
    return null;
  }
}

export async function listReports(): Promise<
  { slug: string; domain: string; score: number; generatedAt: string; name: string }[]
> {
  try {
    const files = await readdir(REPORTS_DIR);
    const reports = await Promise.all(
      files
        .filter((f) => f.endsWith('.json'))
        .map(async (f) => {
          try {
            const report = JSON.parse(await readFile(path.join(REPORTS_DIR, f), 'utf8')) as AuditReport;
            return {
              slug: report.slug,
              domain: report.target.domain,
              score: report.score.overall,
              generatedAt: report.generatedAt,
              name: report.identity.name,
            };
          } catch {
            return null;
          }
        }),
    );
    return reports
      .filter((r): r is NonNullable<typeof r> => r !== null)
      .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
  } catch {
    return [];
  }
}
