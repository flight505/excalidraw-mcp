// Phase 4 validation harness. Drives the *exact mechanical loop* from
// plan.md §"Phase 4 — Loop validation" against a live server, with the
// user's drag simulated by an external file edit. Pass/fail is printed
// as a checklist; non-zero exit on any failure.
//
// Run:  pnpm exec tsx src/loop-validation.ts
//
// What this proves:
//  - apply_ops batches a 3-tier diagram in one round trip
//  - external file edits surface as userChanges (renderer-style edit)
//  - subsequent Claude writes leave dragged elements untouched (the
//    architecture's whole point: the brainstorm loop doesn't stomp)
//  - userChanges reports the dragged id at the moment Claude reads it

import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseScene, detectFormat } from './file-format.js';
import { startServer } from './index.js';

type Result = { name: string; ok: boolean; detail?: string };

async function main() {
  const filename = process.argv[2] === '--obsidian' ? 'scene.excalidraw.md' : 'scene.excalidraw';
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'excalidraw-mcp-loop-'));
  const filePath = path.join(tmpDir, filename);
  const running = await startServer({ filePath, port: 0 });
  const base = running.http.url;
  const results: Result[] = [];
  let dragged: { id: string; from: number; to: number } | null = null;

  try {
    // Step 1: "draw a 3-tier web app" via apply_ops.
    type ApplyOpsResp = { results: Array<{ ok: boolean; result?: { id?: string } }> };
    const batch = await post<ApplyOpsResp>(base, '/tools/apply_ops', {
      ops: [
        { tool: 'add_node', input: { label: 'Frontend', role: 'frontend' } },
        { tool: 'add_node', input: { label: 'API', role: 'api' } },
        { tool: 'add_node', input: { label: 'DB', role: 'database' } },
      ],
    });
    const ids = batch.results.map((r) => r.result?.id ?? '');
    const [frontendId, apiId, dbId] = ids as [string, string, string];

    // Hook up arrows separately so the IDs are concrete.
    await post(base, '/tools/add_arrow', { from_id: frontendId, to_id: apiId });
    await post(base, '/tools/add_arrow', { from_id: apiId, to_id: dbId });

    const sceneAfterDraw = await get(base, '/scene');
    const elemTypes = countTypes(sceneAfterDraw.scene.elements);
    results.push({
      name: '3-tier diagram has 3 rectangles + 2 arrows',
      ok: elemTypes.rectangle === 3 && elemTypes.arrow === 2,
      detail: JSON.stringify(elemTypes),
    });

    // Step 2: user drags the API box (simulated by external file edit).
    // We must wait past the watcher-suppression window before writing.
    await wait(900);
    const apiEl = sceneAfterDraw.scene.elements.find(
      (e: { id: string }) => e.id === apiId,
    ) as { id: string; x: number };
    const originalX = apiEl.x;
    const draggedX = originalX + 250;
    await mutateFileExternally(filePath, (data: { elements: Array<Record<string, unknown>> }) => {
      const target = data.elements.find((e) => e.id === apiId);
      if (target) {
        target.x = draggedX;
        target.version = ((target.version as number) ?? 1) + 1;
      }
    });
    dragged = { id: apiId, from: originalX, to: draggedX };
    await wait(500);

    // Step 3: Claude adds a Redis cache between API and DB. Use apply_ops
    // so it's a single mid-write that exercises the same path Claude
    // would take. The API box must keep its dragged position — i.e. the
    // ops we issue do not touch apiId.
    const cacheBatch = await post<ApplyOpsResp>(base, '/tools/apply_ops', {
      ops: [
        { tool: 'add_node', input: { label: 'Redis', role: 'cache' } },
      ],
    });
    const cacheId = cacheBatch.results[0]!.result!.id!;
    await post(base, '/tools/add_arrow', { from_id: apiId, to_id: cacheId });
    await post(base, '/tools/add_arrow', { from_id: cacheId, to_id: dbId });

    const sceneAfterCache = await get(base, '/scene');
    const apiAfter = sceneAfterCache.scene.elements.find(
      (e: { id: string }) => e.id === apiId,
    ) as { id: string; x: number };
    results.push({
      name: 'API box keeps user-dragged position after Claude adds Redis',
      ok: apiAfter.x === draggedX,
      detail: `expected x=${draggedX}, got x=${apiAfter.x}`,
    });
    const cacheExists = sceneAfterCache.scene.elements.some(
      (e: { id: string }) => e.id === cacheId,
    );
    results.push({ name: 'Redis cache element exists', ok: cacheExists });

    // The post-claude scene's userChanges will be empty here because
    // claude writes rebase the snapshot. The right "what did I move?"
    // moment is *between* the user drag and the next claude write.
    // Re-test that explicitly:
    await mutateFileExternally(filePath, (data: { elements: Array<Record<string, unknown>> }) => {
      const target = data.elements.find((e) => e.id === apiId);
      if (target) {
        target.x = (target.x as number) + 50;
        target.version = ((target.version as number) ?? 1) + 1;
      }
    });
    await wait(500);
    const askingClaude = await get(base, '/scene');
    results.push({
      name: '"what did I move?" surfaces dragged id in userChanges',
      ok: askingClaude.userChanges.includes(apiId),
      detail: JSON.stringify(askingClaude.userChanges),
    });

    // userChanges clears after read — verify.
    const second = await get(base, '/scene');
    results.push({
      name: 'userChanges clears after read (locked decision)',
      ok: second.userChanges.length === 0,
    });

    // Mutation discipline: a Claude update_node on a still-protected id
    // should be skipped. (We need a fresh user edit to put the id back
    // into userChanges.)
    await mutateFileExternally(filePath, (data: { elements: Array<Record<string, unknown>> }) => {
      const target = data.elements.find((e) => e.id === apiId);
      if (target) {
        target.x = (target.x as number) + 7;
        target.version = ((target.version as number) ?? 1) + 1;
      }
    });
    await wait(500);
    const protectedRes = await post(base, '/tools/update_node', {
      id: apiId,
      label: 'API-stomped',
    });
    results.push({
      name: 'update_node refuses protected id without force',
      ok: protectedRes.ok === false && protectedRes.skipped === 'protected',
      detail: JSON.stringify(protectedRes),
    });

    const forced = await post(base, '/tools/update_node', {
      id: apiId,
      label: 'API-forced',
      force: true,
    });
    results.push({
      name: 'update_node honors force:true',
      ok: forced.ok === true,
    });
  } finally {
    await running.stop();
  }

  let failed = 0;
  process.stdout.write('\nPhase 4 — loop validation\n');
  for (const r of results) {
    process.stdout.write(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.name}`);
    if (!r.ok) failed++;
    if (r.detail) process.stdout.write(`  [${r.detail}]`);
    process.stdout.write('\n');
  }
  if (dragged) {
    process.stdout.write(
      `\n  drag simulated: api id=${dragged.id} x:${dragged.from}→${dragged.to}\n`,
    );
  }
  process.stdout.write(`\n${results.length - failed}/${results.length} passed\n`);
  process.exit(failed === 0 ? 0 : 1);
}

async function get(base: string, p: string): Promise<{ scene: { elements: Array<{ id: string; type: string; x?: number; y?: number }> }; userChanges: string[] }> {
  const r = await fetch(`${base}${p}`);
  if (!r.ok) throw new Error(`GET ${p}: ${r.status}`);
  return r.json() as Promise<{ scene: { elements: Array<{ id: string; type: string; x?: number; y?: number }> }; userChanges: string[] }>;
}

async function post<T = Record<string, unknown>>(base: string, p: string, body: unknown): Promise<T> {
  const r = await fetch(`${base}${p}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`POST ${p}: ${r.status} ${await r.text()}`);
  return r.json() as Promise<T>;
}

async function mutateFileExternally(
  filePath: string,
  mutate: (data: { elements: Array<Record<string, unknown>> }) => void,
): Promise<void> {
  // External edit simulation must respect whichever envelope is on disk —
  // an Obsidian-side edit ships back through the same .excalidraw.md
  // shell, not raw JSON.
  const raw = await fs.readFile(filePath, 'utf8');
  const format = detectFormat(filePath);
  const data = parseScene(raw, format) as unknown as { elements: Array<Record<string, unknown>> };
  if (!data) throw new Error(`could not parse ${filePath}`);
  mutate(data);
  const { serialize } = await import('./file-format.js');
  await fs.writeFile(
    filePath,
    serialize(data as never, format),
    'utf8',
  );
}

function countTypes(elements: Array<{ type: string; isDeleted?: boolean }>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of elements) {
    if (e.isDeleted) continue;
    out[e.type] = (out[e.type] ?? 0) + 1;
  }
  return out;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

main().catch((err) => {
  process.stderr.write(`fatal: ${err instanceof Error ? err.stack : String(err)}\n`);
  process.exit(1);
});
