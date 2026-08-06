/**
 * Headless-browser fetch, used for exactly one thing: comparing what a browser
 * sees against what a plain HTTP client sees (the raw-vs-rendered gap).
 *
 * One page load per audit. This is not a crawler.
 *
 * If Chromium isn't installed the audit must still complete — the render check
 * degrades to "unavailable" with the reason printed in the report rather than
 * silently scoring zero.
 */

export type RenderResult =
  | { ok: true; html: string; finalUrl: string; consoleErrors: string[] }
  | { ok: false; reason: string };

export async function renderPage(url: string, timeoutMs = 30_000): Promise<RenderResult> {
  let chromium: typeof import('playwright').chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    return { ok: false, reason: 'Playwright is not installed — run `pnpm exec playwright install chromium`.' };
  }

  let browser: import('playwright').Browser | undefined;
  try {
    browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      reason: /Executable doesn.t exist|browserType.launch/i.test(message)
        ? 'Chromium binary missing — run `pnpm exec playwright install chromium`.'
        : `Could not start a headless browser: ${message}`,
    };
  }

  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      locale: 'en-GB',
    });
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error' && consoleErrors.length < 10) consoleErrors.push(msg.text().slice(0, 300));
    });

    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    // Give client-side frameworks a beat to paint their content, but don't wait
    // on networkidle — analytics beacons and chat widgets never go idle.
    await page.waitForTimeout(2500);
    try {
      await page.waitForLoadState('networkidle', { timeout: 5000 });
    } catch {
      /* expected on sites with long-polling widgets — the 2.5s wait is enough */
    }

    const html = await page.content();
    const finalUrl = page.url();
    return { ok: true, html, finalUrl, consoleErrors };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  } finally {
    await browser.close().catch(() => {});
  }
}
