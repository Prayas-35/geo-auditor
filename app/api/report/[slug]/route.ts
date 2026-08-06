import { loadReport } from '@/lib/geo/store';

export const runtime = 'nodejs';

/** The full audit as JSON — every raw observation the report was built from. */
export async function GET(_request: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const report = await loadReport(slug);
  if (!report) return Response.json({ error: 'No report with that id.' }, { status: 404 });

  return new Response(JSON.stringify(report, null, 2), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `inline; filename="geo-audit-${slug}.json"`,
      'cache-control': 'no-store',
    },
  });
}
