import { runAudit } from '@/lib/geo/audit';
import type { AuditInput, ProgressEvent } from '@/lib/geo/types';

// Playwright, the filesystem store and long-running requests all need Node.
export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * Streams newline-delimited JSON progress events while the audit runs.
 *
 * An audit takes 40-120 seconds — mostly waiting on the live AI engine. Streaming
 * means the user watches real work happen with real intermediate findings instead
 * of a spinner, and a partial failure is visible at the moment it happens rather
 * than being discovered in the final payload.
 */
export async function POST(request: Request) {
  let input: AuditInput;
  try {
    input = (await request.json()) as AuditInput;
  } catch {
    return Response.json({ error: 'Send a JSON body with a "url" field.' }, { status: 400 });
  }
  if (!input?.url || typeof input.url !== 'string') {
    return Response.json({ error: 'Enter a website address to audit.' }, { status: 400 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: ProgressEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          closed = true;
        }
      };

      try {
        const report = await runAudit(input, send);
        send({ type: 'done', slug: report.slug, report });
      } catch (err) {
        send({ type: 'error', message: err instanceof Error ? err.message : String(err) });
      } finally {
        closed = true;
        try {
          controller.close();
        } catch {
          /* already closed by the client disconnecting */
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      'x-accel-buffering': 'no',
    },
  });
}
