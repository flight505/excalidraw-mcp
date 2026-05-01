// Round-trip + detection tests for the file-format adapter.
// Run:  cd packages/server && pnpm exec node --import tsx --test src/file-format.test.ts

import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { detectFormat, parseScene, readScene, serialize, writeScene } from './file-format.js';
import { EMPTY_SCENE } from './types.js';

const sampleScene = {
  ...EMPTY_SCENE,
  elements: [
    {
      id: 'rect-1',
      type: 'rectangle',
      x: 10,
      y: 20,
      width: 100,
      height: 50,
      version: 3,
      boundElements: [{ type: 'text', id: 'rect-1-text' }],
    },
    {
      id: 'rect-1-text',
      type: 'text',
      x: 10,
      y: 20,
      text: 'Hello',
      containerId: 'rect-1',
      version: 1,
    },
  ],
};

test('detectFormat picks json by default and obsidian-md by extension', () => {
  assert.equal(detectFormat('/tmp/scene.excalidraw'), 'json');
  assert.equal(detectFormat('/tmp/scene.json'), 'json');
  assert.equal(detectFormat('/tmp/note.excalidraw.md'), 'obsidian-md');
});

test('serialize → parseScene round-trips JSON format', () => {
  const text = serialize(sampleScene, 'json');
  const back = parseScene(text, 'json');
  assert.equal(back?.elements.length, 2);
  assert.equal(back?.elements[0]?.id, 'rect-1');
});

test('serialize → parseScene round-trips Obsidian envelope', () => {
  const text = serialize(sampleScene, 'obsidian-md');
  // Sanity: looks like a markdown document
  assert.match(text, /excalidraw-plugin: parsed/);
  assert.match(text, /^# Drawing$/m);
  assert.match(text, /Hello \^rect-1-text/);
  // And the JSON we embed parses back to the same scene
  const back = parseScene(text, 'obsidian-md');
  assert.equal(back?.elements.length, 2);
  assert.equal(back?.elements[1]?.id, 'rect-1-text');
});

test('parseScene tolerates a generic ``` block whose body is JSON', () => {
  const md = ['# Drawing', '```', '{"type":"excalidraw","version":2,"source":"x","elements":[],"appState":{},"files":{}}', '```'].join('\n');
  const back = parseScene(md, 'obsidian-md');
  assert.equal(back?.type, 'excalidraw');
});

test('writeScene + readScene round-trip on disk for both formats', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'excalidraw-mcp-fmt-'));
  for (const name of ['scene.excalidraw', 'scene.excalidraw.md']) {
    const filePath = path.join(dir, name);
    await writeScene(filePath, sampleScene);
    const back = await readScene(filePath);
    assert.equal(back?.elements.length, 2, `round-trip failed for ${name}`);
  }
});

test('readScene returns null for a missing file', async () => {
  const back = await readScene('/tmp/__definitely-not-there__.excalidraw');
  assert.equal(back, null);
});
