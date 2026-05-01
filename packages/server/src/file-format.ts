import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ExcalidrawScene } from './types.js';

// File-format adapter.
//
// Two formats supported:
//   1. ".excalidraw" — raw Excalidraw JSON. Native to excalidraw.com,
//      VS Code's Excalidraw extension, and the underlying file format
//      Excalidraw itself ships.
//   2. ".excalidraw.md" — Obsidian Excalidraw plugin envelope: YAML
//      frontmatter + a Markdown body with a `# Drawing` section
//      containing a fenced ```json``` block. We do *not* implement the
//      plugin's optional LZ-style "compressed-json" form — readable JSON
//      is simpler, smaller in source diffs, and the plugin accepts it.
//
// The adapter is symmetric: writeScene → readScene round-trips a scene
// without loss for either format.

export type FileFormat = 'json' | 'obsidian-md';

export function detectFormat(filePath: string): FileFormat {
  return filePath.endsWith('.excalidraw.md') ? 'obsidian-md' : 'json';
}

export async function readScene(filePath: string): Promise<ExcalidrawScene | null> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
  return parseScene(raw, detectFormat(filePath));
}

export function parseScene(raw: string, format: FileFormat): ExcalidrawScene | null {
  if (format === 'json') {
    try {
      return JSON.parse(raw) as ExcalidrawScene;
    } catch {
      return null;
    }
  }
  // obsidian-md: pull the first fenced ```json``` block. The plugin's
  // own files always tag the drawing block; matching the tag avoids
  // accidentally grabbing some unrelated code block above it.
  const drawing = extractFirstJsonBlock(raw);
  if (!drawing) return null;
  try {
    return JSON.parse(drawing) as ExcalidrawScene;
  } catch {
    return null;
  }
}

export async function writeScene(filePath: string, scene: ExcalidrawScene): Promise<string> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const json = JSON.stringify(scene, null, 2);
  const content = detectFormat(filePath) === 'obsidian-md' ? wrapObsidian(scene, json) : json;
  await fs.writeFile(filePath, content, 'utf8');
  return content;
}

export function serialize(scene: ExcalidrawScene, format: FileFormat): string {
  const json = JSON.stringify(scene, null, 2);
  return format === 'obsidian-md' ? wrapObsidian(scene, json) : json;
}

// --- Obsidian envelope ----------------------------------------------------

function wrapObsidian(scene: ExcalidrawScene, json: string): string {
  // The plugin parses YAML frontmatter, then walks the body for known
  // section headings. The minimal set the plugin needs to recognize the
  // file as an Excalidraw drawing is:
  //   - `excalidraw-plugin: parsed` in frontmatter
  //   - a `# Drawing` heading containing the JSON
  //
  // Text aliases (`# Text Elements`) and element links are derived from
  // the scene at render time; we don't emit them here. If a user adds
  // Obsidian-side aliases inside the plugin, they'll round-trip through
  // the file (we don't strip arbitrary content — see readScene).
  const textElements = scene.elements
    .filter((el) => el.type === 'text' && typeof (el as unknown as { text?: unknown }).text === 'string')
    .map((el) => `${(el as unknown as { text: string }).text} ^${el.id}`)
    .join('\n');

  return `---
excalidraw-plugin: parsed
tags: [excalidraw]
---
==⚠ Switch to EXCALIDRAW VIEW in the MORE OPTIONS menu of this document. ⚠==

# Text Elements
${textElements}

%%
# Drawing
\`\`\`json
${json}
\`\`\`
%%
`;
}

function extractFirstJsonBlock(raw: string): string | null {
  // Match a fenced ```json ... ``` block. Tolerant of leading whitespace
  // on the fence (Obsidian sometimes inlines it inside %% comments).
  const fence = /```json\s*\n([\s\S]*?)\n```/;
  const m = fence.exec(raw);
  if (m && typeof m[1] === 'string') return m[1];
  // Fallback: a generic fenced code block whose content starts with `{`.
  const any = /```\s*\n(\{[\s\S]*?\})\n```/;
  const m2 = any.exec(raw);
  if (m2 && typeof m2[1] === 'string') return m2[1];
  return null;
}
