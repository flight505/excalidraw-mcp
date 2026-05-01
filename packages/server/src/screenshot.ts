// Server-side scene → PNG via headless Chromium against the mounted
// /render/. The point of this tool is letting Claude (a vision-capable
// model) actually *look* at the diagram it's making — closing the
// architectural loop the user called out: a JSON write API alone makes
// the agent write confidently and badly because it can't see its work.
//
// Implementation notes:
//   - One browser, one page, kept warm. Launch is the slow step
//     (~700ms cold); reuse drops subsequent screenshots to ~300ms.
//   - The page lives at /render/ and stays subscribed via WS. By the
//     time render_png is called, the renderer has already received
//     whatever Claude wrote.
//   - Mutex: concurrent render_png calls would race on the same page,
//     so we serialize them via a promise chain.
//   - Fit-to-content via excalidrawAPI.scrollToContent(elements,
//     { fitToContent: true }). Falls through gracefully if the API
//     isn't exposed yet (renderer build out of date).

import type { Browser, Page } from 'playwright';

let browser: Browser | null = null;
let page: Page | null = null;
let pageBaseUrl: string | null = null;
let queue: Promise<unknown> = Promise.resolve();

const VIEWPORT_DEFAULT = { width: 1600, height: 1100 };

export type CaptureOptions = {
  baseUrl: string;
  viewport?: { width: number; height: number };
  fit?: boolean; // default true
};

export type CaptureResult = {
  data: string; // base64
  mimeType: 'image/png';
  width: number;
  height: number;
  elements: number;
};

export async function captureScene(opts: CaptureOptions): Promise<CaptureResult> {
  // Serialize: one screenshot at a time, even across concurrent callers.
  const next = queue.then(() => doCapture(opts), () => doCapture(opts));
  queue = next.catch(() => undefined);
  return next as Promise<CaptureResult>;
}

async function doCapture(opts: CaptureOptions): Promise<CaptureResult> {
  const viewport = opts.viewport ?? VIEWPORT_DEFAULT;
  const fit = opts.fit ?? true;

  if (!browser) {
    const { chromium } = await import('playwright');
    browser = await chromium.launch({ headless: true });
  }

  if (!page || pageBaseUrl !== opts.baseUrl) {
    if (page) await page.close().catch(() => undefined);
    page = await browser.newPage({ viewport });
    await page.goto(`${opts.baseUrl}/render/`, { waitUntil: 'load' });
    await page.waitForFunction(
      // Runs in the browser context — DOM globals are available at
      // runtime even though Node TS lib doesn't surface them here.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      `(() => {
        const c = document.querySelector('canvas.excalidraw__canvas.interactive');
        return !!c && c.getBoundingClientRect().width > 100;
      })()`,
      { timeout: 10_000 },
    );
    pageBaseUrl = opts.baseUrl;
  } else if (page.viewportSize()?.width !== viewport.width || page.viewportSize()?.height !== viewport.height) {
    await page.setViewportSize(viewport);
  }

  // Let any pending WS scene push apply + Excalidraw reconcile.
  await page.waitForTimeout(180);

  // Fit-to-content via the renderer's exposed API. If the renderer
  // wasn't rebuilt with the window.excalidrawAPI bridge, fall back to
  // a no-op (we still take a screenshot of whatever's on screen).
  const elements = (await page.evaluate(`(() => {
    const api = window.excalidrawAPI;
    if (!api) return -1;
    const els = api.getSceneElements().filter((e) => !e.isDeleted);
    if (${fit ? 'true' : 'false'} && els.length > 0) {
      api.scrollToContent(els, { fitToContent: true, animate: false });
    }
    return els.length;
  })()`)) as number;

  // Give the canvas a tick to redraw post-fit.
  await page.waitForTimeout(120);

  const buf = await page.screenshot({ type: 'png', fullPage: false });

  return {
    data: buf.toString('base64'),
    mimeType: 'image/png',
    width: viewport.width,
    height: viewport.height,
    elements: elements < 0 ? 0 : elements,
  };
}

export async function shutdownScreenshot(): Promise<void> {
  try {
    if (page) await page.close();
  } catch {
    /* ignore */
  }
  page = null;
  pageBaseUrl = null;
  try {
    if (browser) await browser.close();
  } catch {
    /* ignore */
  }
  browser = null;
}
