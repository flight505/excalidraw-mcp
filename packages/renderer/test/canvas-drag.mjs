// Renderer canvas-drag test. Closes the gap left by Phase 3, where the
// user-side onChange→PUT path was only verified by typecheck + a static
// WS push test. This drives a real pointer drag on the Excalidraw canvas
// and confirms the server's scene reflects the gesture.
//
// Why pointer events through evaluate() rather than playwright's mouse
// API: Excalidraw renders to <canvas>, so the element-relative drag
// helpers don't apply. Playwright's page.mouse works too, but synthetic
// pointer events match exactly what we did manually during validation.
//
// Prereqs:
//   - server + vite running:  pnpm dev:all
//   - chromium installed:     pnpm exec playwright install chromium
//
// Run:
//   pnpm exec node packages/renderer/test/canvas-drag.mjs

import { chromium } from 'playwright';

const SERVER = process.env.EXCALIDRAW_SERVER ?? 'http://localhost:3333';
const RENDERER = process.env.EXCALIDRAW_RENDERER ?? 'http://localhost:5173';

const results = [];
const ok = (name, pass, detail) => results.push({ name, pass, detail });

async function main() {
  // 1. Pre-seed a rectangle at known coordinates so we know where to grab.
  const seed = await postJson(`${SERVER}/tools/add_node`, {
    label: 'Drag-Me',
    role: 'frontend',
    position: { x: 300, y: 250 },
    size: { width: 180, height: 80 },
  });
  const rectId = seed.id;
  ok('seed rectangle', !!rectId, rectId);

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  try {
    await page.goto(RENDERER, { waitUntil: 'load' });
    // Excalidraw mounts asynchronously; wait until the interactive canvas
    // has its real size.
    await page.waitForFunction(() => {
      const c = document.querySelector('canvas.excalidraw__canvas.interactive');
      return !!c && c.getBoundingClientRect().width > 100;
    }, { timeout: 5000 });

    // 2. Drive a real pointer drag. Center of seeded box is (390, 290) in
    // canvas coords; drag to (700, 450) → delta (+310, +160).
    await page.evaluate(async () => {
      const canvas = document.querySelector('canvas.excalidraw__canvas.interactive');
      const rect = canvas.getBoundingClientRect();
      const startX = rect.left + 390;
      const startY = rect.top + 290;
      const endX = rect.left + 700;
      const endY = rect.top + 450;

      const fire = (type, x, y, buttons) => {
        canvas.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: 1,
            pointerType: 'mouse',
            isPrimary: true,
            button: buttons === 0 ? -1 : 0,
            buttons,
            clientX: x,
            clientY: y,
            view: window,
          }),
        );
      };

      fire('pointerdown', startX, startY, 1);
      await new Promise((r) => setTimeout(r, 60));
      for (let t = 0.2; t <= 1; t += 0.2) {
        fire(
          'pointermove',
          startX + (endX - startX) * t,
          startY + (endY - startY) * t,
          1,
        );
        await new Promise((r) => setTimeout(r, 30));
      }
      fire('pointerup', endX, endY, 0);
    });

    // 3. Wait past the renderer's 350ms debounce + PUT roundtrip + watcher.
    await new Promise((r) => setTimeout(r, 1000));

    // 4. Verify the server saw the move.
    const scene = await getJson(`${SERVER}/scene`);
    const moved = scene.scene.elements.find((e) => e.id === rectId);
    ok('rectangle exists in server scene', !!moved);
    if (moved) {
      ok(
        'rectangle moved horizontally (Δx in 250..350)',
        moved.x - 300 >= 250 && moved.x - 300 <= 350,
        `x: 300 → ${moved.x} (Δ${moved.x - 300})`,
      );
      ok(
        'rectangle moved vertically (Δy in 120..200)',
        moved.y - 250 >= 120 && moved.y - 250 <= 200,
        `y: 250 → ${moved.y} (Δ${moved.y - 250})`,
      );
    }
    ok(
      'userChanges includes the dragged id',
      scene.userChanges.includes(rectId),
      JSON.stringify(scene.userChanges),
    );
  } finally {
    await browser.close();
  }

  let failed = 0;
  process.stdout.write('\nrenderer canvas-drag test\n');
  for (const r of results) {
    process.stdout.write(`  ${r.pass ? 'PASS' : 'FAIL'}  ${r.name}`);
    if (!r.pass) failed++;
    if (r.detail) process.stdout.write(`  [${r.detail}]`);
    process.stdout.write('\n');
  }
  process.stdout.write(`\n${results.length - failed}/${results.length} passed\n`);
  process.exit(failed === 0 ? 0 : 1);
}

async function postJson(url, body) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${url}: ${r.status} ${await r.text()}`);
  return r.json();
}

async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

main().catch((err) => {
  process.stderr.write(`fatal: ${err?.stack ?? err}\n`);
  process.exit(1);
});
