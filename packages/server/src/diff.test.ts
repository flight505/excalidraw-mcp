// Diff regression tests. The lead test reproduces the bug Jesper hit:
// after Claude wrote ~37 elements, his renderer round-tripped them
// back as a "user" PUT. Excalidraw had bumped `version` on its own
// updateScene echo — geometry, label, color, all unchanged — and the
// version-counter diff flagged every single one as user-touched. The
// fix: compare a stable content fingerprint, not the version counter.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffSceneIds, stableJson } from './diff.js';
import { EMPTY_SCENE, type ExcalidrawScene } from './types.js';

const baseRect = {
  id: 'rect-1',
  type: 'rectangle',
  x: 100,
  y: 100,
  width: 180,
  height: 80,
  backgroundColor: '#a5d8ff',
  strokeColor: '#1971c2',
  isDeleted: false,
};

const sceneWith = (...elements: object[]): ExcalidrawScene => ({
  ...EMPTY_SCENE,
  elements: elements as ExcalidrawScene['elements'],
});

test('round-trip echo: same content, different version → not flagged', () => {
  const before = sceneWith({ ...baseRect, version: 1, versionNonce: 111, updated: 1000, seed: 42 });
  const after = sceneWith({ ...baseRect, version: 7, versionNonce: 999, updated: 9999, seed: 42 });
  assert.deepEqual(diffSceneIds(before, after), []);
});

test('real geometry move → flagged', () => {
  const before = sceneWith({ ...baseRect, version: 1 });
  const after = sceneWith({ ...baseRect, x: 500, version: 2 });
  assert.deepEqual(diffSceneIds(before, after), ['rect-1']);
});

test('real label change → flagged', () => {
  const before = sceneWith(
    { ...baseRect, version: 1 },
    { id: 't1', type: 'text', text: 'Old', containerId: 'rect-1', version: 1 },
  );
  const after = sceneWith(
    { ...baseRect, version: 2 },
    { id: 't1', type: 'text', text: 'New', containerId: 'rect-1', version: 2 },
  );
  assert.deepEqual(diffSceneIds(before, after), ['t1']);
});

test('real color change → flagged', () => {
  const before = sceneWith({ ...baseRect, version: 1 });
  const after = sceneWith({ ...baseRect, backgroundColor: '#ffa8a8', version: 2 });
  assert.deepEqual(diffSceneIds(before, after), ['rect-1']);
});

test('addition → flagged', () => {
  const before = sceneWith({ ...baseRect, version: 1 });
  const after = sceneWith(
    { ...baseRect, version: 1 },
    { ...baseRect, id: 'rect-2', version: 1 },
  );
  assert.deepEqual(diffSceneIds(before, after), ['rect-2']);
});

test('removal → flagged', () => {
  const before = sceneWith({ ...baseRect, version: 1 });
  const after = sceneWith();
  assert.deepEqual(diffSceneIds(before, after), ['rect-1']);
});

test('soft-delete (isDeleted true) → flagged', () => {
  const before = sceneWith({ ...baseRect, version: 1 });
  const after = sceneWith({ ...baseRect, isDeleted: true, version: 2 });
  assert.deepEqual(diffSceneIds(before, after), ['rect-1']);
});

test('the 37-element Sonic-architecture case: 0 of 37 flagged on echo', () => {
  // Synthesise a scene resembling Jesper's case — many rects, many
  // arrows — and roundtrip it with version+versionNonce bumps on every
  // element. None should be flagged.
  const before = sceneWith(
    ...Array.from({ length: 37 }, (_, i) => ({
      ...baseRect,
      id: `el-${i}`,
      x: 100 + (i % 6) * 200,
      y: 100 + Math.floor(i / 6) * 120,
      version: 1,
      versionNonce: i * 1000,
      updated: 5000,
      seed: i,
    })),
  );
  const after = sceneWith(
    ...before.elements.map((el, i) => ({
      ...el,
      version: 5 + i,                    // bumped
      versionNonce: 800_000 + i,         // bumped
      updated: 9_000_000,                // bumped
      seed: el.seed,                     // seed is per-element stable
    })),
  );
  const flagged = diffSceneIds(before, after);
  assert.equal(
    flagged.length,
    0,
    `expected 0 flagged on pure round-trip, got ${flagged.length}: ${JSON.stringify(flagged.slice(0, 5))}…`,
  );
});

test('stableJson sorts keys and drops volatile fields at every depth', () => {
  const a = stableJson({ version: 1, x: 10, y: 20, nested: { seed: 4, foo: 'bar' } });
  const b = stableJson({ y: 20, nested: { foo: 'bar', seed: 99 }, x: 10, versionNonce: 9999 });
  assert.equal(a, b);
});
