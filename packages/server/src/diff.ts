import type { ExcalidrawElement, ExcalidrawScene } from './types.js';

// Identity-by-id diff. Returns the set of element IDs that differ
// between `prev` and `next` — added, removed, or content-changed.
// Tradeoff (per plan): rename/restructure loses identity; acceptable
// for the v1 brainstorm UX where edits are drag/delete/add.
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

// Volatile fields Excalidraw bumps on its own internal bookkeeping —
// crucially, on every `updateScene()` echo, even when the user didn't
// touch a thing. Comparing these as a change signal is what made
// `userChanges` flag every Claude write that round-tripped through the
// renderer (the bug you hit: 109 entries reported, only 2 real edits).
const VOLATILE_KEYS = new Set([
  'version',
  'versionNonce',
  'updated',
  'seed',
]);

function elementChanged(a: ExcalidrawElement, b: ExcalidrawElement): boolean {
  return stableJson(a) !== stableJson(b);
}

// Deterministic JSON: drops VOLATILE_KEYS at every depth, sorts object
// keys so two semantically-identical elements always serialize the same
// way. Used as a content fingerprint, not for storage.
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v as Record<string, unknown>).sort()) {
        if (VOLATILE_KEYS.has(k)) continue;
        out[k] = (v as Record<string, unknown>)[k];
      }
      return out;
    }
    return v;
  });
}
