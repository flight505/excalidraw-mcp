#!/usr/bin/env node
// End-to-end test of the render_png tool. Spawns the built CLI in serve
// mode on an ephemeral port (does NOT touch a running 3333 bridge),
// pre-seeds a small scene, calls /tools/render_png, decodes the base64,
// writes a PNG to /tmp, and reports its dimensions + size.

import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';

const PORT = '3411';
const FILE = '/tmp/excalidraw-mcp-render-png.excalidraw';

const server = spawn(
  process.execPath,
  [
    '/Users/jesper/Projects/Dev_projects/Tools/Diagramspace/packages/server/dist/cli.js',
    'serve',
    '--port', PORT,
    '--file', FILE,
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] },
);
server.stderr.on('data', (b) => process.stderr.write(`[srv] ${b}`));

try {
  // wait for ready
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://localhost:${PORT}/health`);
      if (r.ok) break;
    } catch {}
    await wait(150);
  }

  // pre-seed scene
  await fetch(`http://localhost:${PORT}/tools/apply_ops`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      ops: [
        { tool: 'add_node', input: { label: 'Frontend', role: 'frontend', position: { x: 100, y: 100 } } },
        { tool: 'add_node', input: { label: 'API', role: 'api', position: { x: 360, y: 100 } } },
        { tool: 'add_node', input: { label: 'DB', role: 'database', position: { x: 620, y: 100 } } },
      ],
    }),
  }).then((r) => r.json());

  const scene = await (await fetch(`http://localhost:${PORT}/scene`)).json();
  const ids = scene.scene.elements.filter((e) => e.type === 'rectangle').map((e) => e.id);
  await fetch(`http://localhost:${PORT}/tools/add_arrow`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ from_id: ids[0], to_id: ids[1] }),
  });
  await fetch(`http://localhost:${PORT}/tools/add_arrow`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ from_id: ids[1], to_id: ids[2] }),
  });

  // render_png
  const t0 = Date.now();
  const r = await fetch(`http://localhost:${PORT}/tools/render_png`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
  });
  const result = await r.json();
  const ms = Date.now() - t0;

  if (result.error) {
    console.error('FAIL:', result.error);
    process.exit(1);
  }

  const png = Buffer.from(result.data, 'base64');
  const out = '/tmp/excalidraw-mcp-render-png.png';
  writeFileSync(out, png);

  // PNG header sanity: 89 50 4E 47 0D 0A 1A 0A
  const isPng = png[0] === 0x89 && png[1] === 0x50 && png[2] === 0x4e && png[3] === 0x47;
  // IHDR width is bytes 16..19, height 20..23 (big-endian)
  const w = png.readUInt32BE(16);
  const h = png.readUInt32BE(20);

  console.log('render_png:');
  console.log(`  status:   ${r.status}`);
  console.log(`  base64:   ${result.data.length} chars`);
  console.log(`  bytes:    ${png.length}`);
  console.log(`  PNG sig:  ${isPng ? 'OK' : 'BAD'}`);
  console.log(`  IHDR:     ${w}×${h}`);
  console.log(`  reported: ${result.width}×${result.height}, ${result.elements} elements`);
  console.log(`  duration: ${ms}ms`);
  console.log(`  saved:    ${out}`);

  // second call should be faster (browser/page warm)
  const t1 = Date.now();
  await fetch(`http://localhost:${PORT}/tools/render_png`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
  }).then((r) => r.json());
  console.log(`  second call: ${Date.now() - t1}ms (warm)`);

  if (!isPng) {
    console.error('FAIL: invalid PNG');
    process.exit(1);
  }
  if (w !== result.width || h !== result.height) {
    console.error(`FAIL: PNG dimensions ${w}×${h} != reported ${result.width}×${result.height}`);
    process.exit(1);
  }
} finally {
  server.kill('SIGTERM');
  await wait(200);
}

console.log('\nPASS');
