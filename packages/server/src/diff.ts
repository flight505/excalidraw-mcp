import type { ExcalidrawElement, ExcalidrawScene } from './types.js';

// Identity-by-id diff. Returns the set of element IDs that differ between
// `prev` and `next` — added, removed, or version-changed. Tradeoff (per
// plan): rename/restructure loses identity; that's acceptable for the v1
// brainstorm UX where edits are drag/delete/add rather than restructure.
export function diffSceneIds(prev: ExcalidrawScene, next: ExcalidrawScene): string[] {
  const prevById = new Map<string, ExcalidrawElement>();
  for (const el of prev.elements) prevById.set(el.id, el);
  const nextIds = new Set<string>();
  const changed: string[] = [];

  for (const el of next.elements) {
    nextIds.add(el.id);
    const before = prevById.get(el.id);
    if (!before) {
      changed.push(el.id);
      continue;
    }
    if (elementChanged(before, el)) changed.push(el.id);
  }

  for (const id of prevById.keys()) {
    if (!nextIds.has(id)) changed.push(id);
  }

  return changed;
}

function elementChanged(a: ExcalidrawElement, b: ExcalidrawElement): boolean {
  // Excalidraw bumps `version` on any mutation. Prefer that signal.
  if (typeof a.version === 'number' && typeof b.version === 'number') {
    return a.version !== b.version;
  }
  // Fallback: compare a few load-bearing geometry fields.
  return a.x !== b.x || a.y !== b.y || a.width !== b.width || a.height !== b.height;
}
