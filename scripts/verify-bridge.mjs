#!/usr/bin/env node
// Verifies the built MCP stdio bridge is fit for Claude Desktop.
//
// Why this exists: pnpm wrappers can leak shell text onto stdout, which
// silently breaks the MCP stdio transport (Claude Desktop hangs for 60s
// on initialize, then cancels). This harness spawns `node dist/cli.js
// mcp-stdio` directly and asserts:
//   1. initialize handshake succeeds in < 5s
//   2. tools/list returns the full v1 tool catalogue
//   3. a tools/call (add_node) round-trips
//   4. stdout contains zero non-JSON bytes from start to finish
//
// Run after every server change:
//   pnpm bootstrap            # builds; or
//   pnpm verify-bridge        # build + verify

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(repoRoot, 'packages/server/dist/cli.js');
const filePath = `/tmp/excalidraw-mcp-verify-${process.pid}.excalidraw`;
const port = '3399';

if (!existsSync(cliPath)) {
  process.stderr.write(`error: ${cliPath} not found — run 'pnpm bootstrap' or 'pnpm build' first.\n`);
  process.exit(1);
}

const child = spawn(
  process.execPath,
  [cliPath, 'mcp-stdio', '--port', port, '--file', filePath],
  { stdio: ['pipe', 'pipe', 'pipe'] },
);

let nonJsonBytes = 0;
let nonJsonSample = '';
const stderrBuf = [];
const pending = new Map();
let nextId = 1;

createInterface({ input: child.stdout }).on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    nonJsonBytes += Buffer.byteLength(line);
    if (!nonJsonSample) nonJsonSample = line.slice(0, 200);
    return;
  }
  if (msg.id != null && pending.has(msg.id)) {
    const cb = pending.get(msg.id);
    pending.delete(msg.id);
    cb(msg);
  }
});
child.stderr.on('data', (b) => stderrBuf.push(b.toString()));

const send = (method, params) => {
  const id = nextId++;
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout: ${method}`)), 5_000);
    pending.set(id, (msg) => {
      clearTimeout(t);
      resolve(msg);
    });
  });
};

const results = [];
const ok = (name, pass, detail) => results.push({ name, pass, detail });

try {
  const t0 = Date.now();
  const init = await send('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'verify-bridge', version: '0' },
  });
  const initMs = Date.now() - t0;
  ok('initialize handshake < 5s', !!init.result?.serverInfo && initMs < 5000, `${initMs}ms`);
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

  const list = await send('tools/list', {});
  const tools = (list.result?.tools ?? []).map((t) => t.name).sort();
  const expected = ['add_arrow', 'add_node', 'apply_ops', 'get_scene', 'remove', 'render_png', 'update_node'];
  ok(
    'tools/list returns the v1 tool catalogue',
    JSON.stringify(tools) === JSON.stringify(expected),
    JSON.stringify(tools),
  );

  const call = await send('tools/call', {
    name: 'add_node',
    arguments: { label: 'Verify', role: 'cache' },
  });
  const id = call.result?.structuredContent?.id ?? JSON.parse(call.result?.content?.[0]?.text ?? '{}').id;
  ok('tools/call add_node round-trips with id', typeof id === 'string' && id.length > 8, id);

  // render_png: must return one image content block, not text. This is
  // what makes Claude actually *see* the diagram on subsequent turns.
  const png = await send('tools/call', { name: 'render_png', arguments: {} });
  const blocks = png.result?.content ?? [];
  const img = blocks.find((b) => b.type === 'image');
  ok(
    'render_png returns an image content block (not text)',
    blocks.length === 1 &&
      img?.type === 'image' &&
      img?.mimeType === 'image/png' &&
      typeof img?.data === 'string' &&
      img.data.length > 1000 &&
      png.result?.isError !== true,
    img ? `${img.mimeType}, ${img.data.length} chars` : 'no image block',
  );

  // Bridge spawned an in-process server on `port`; check the renderer is
  // mounted there. If the renderer dist is missing the server still
  // starts but reports the reason in stderr.
  const indexRes = await fetch(`http://localhost:${port}/render/`);
  const indexHtml = await indexRes.text();
  ok('GET /render/ returns built index.html', indexRes.status === 200 && indexHtml.includes('<title>excalidraw-mcp renderer</title>'), `${indexRes.status}`);
  const assetMatch = indexHtml.match(/\/render\/assets\/[A-Za-z0-9_.-]+\.js/);
  if (assetMatch) {
    const assetRes = await fetch(`http://localhost:${port}${assetMatch[0]}`);
    ok('built JS asset loads from /render/assets/', assetRes.status === 200 && (assetRes.headers.get('content-type') ?? '').startsWith('text/javascript'), `${assetRes.status} ${assetRes.headers.get('content-type')}`);
  } else {
    ok('built JS asset loads from /render/assets/', false, 'no /render/assets/* reference in index.html');
  }
} finally {
  child.kill('SIGTERM');
}

ok(
  'stdout contains zero non-JSON bytes',
  nonJsonBytes === 0,
  nonJsonBytes === 0 ? '0 bytes' : `${nonJsonBytes} bytes — sample: ${nonJsonSample}`,
);

let failed = 0;
process.stdout.write('\nverify-bridge\n');
for (const r of results) {
  process.stdout.write(`  ${r.pass ? 'PASS' : 'FAIL'}  ${r.name}`);
  if (!r.pass) failed++;
  if (r.detail) process.stdout.write(`  [${r.detail}]`);
  process.stdout.write('\n');
}
process.stdout.write(`\n${results.length - failed}/${results.length} passed\n`);
if (stderrBuf.length) {
  process.stdout.write('\nstderr (informational only):\n');
  process.stdout.write(stderrBuf.join('').replace(/^/gm, '  '));
  if (!stderrBuf.join('').endsWith('\n')) process.stdout.write('\n');
}
process.exit(failed === 0 ? 0 : 1);
