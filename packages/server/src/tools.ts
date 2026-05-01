import { createArrow, type ShapeBox } from './arrows.js';
import { bumpVersion, createNode, type CreateNodeInput } from './elements.js';
import { autoPosition } from './layout.js';
import type { SceneStore } from './scene.js';
import type { ExcalidrawElement, ExcalidrawScene } from './types.js';

// Each tool takes the current scene + input, returns a new scene plus a
// tool-specific result. The HTTP layer wraps this with SceneStore.setScene
// using origin='claude' so userChanges are correctly cleared on the
// lastClaudeScene snapshot.

export type AddNodeInput = CreateNodeInput;
export type AddNodeResult = { id: string };

export type AddArrowInput = {
  from_id: string;
  to_id: string;
  label?: string;
  strokeColor?: string;
};
export type AddArrowResult = { id: string };

export type UpdateNodeInput = {
  id: string;
  label?: string;
  position?: { x: number; y: number };
  size?: { width: number; height: number };
  backgroundColor?: string;
  strokeColor?: string;
  force?: boolean;
};
export type UpdateNodeResult = { ok: boolean; skipped?: 'protected' | 'not_found' };

export type RemoveInput = { id: string; force?: boolean };
export type RemoveResult = { ok: boolean; skipped?: 'protected' | 'not_found' };

export type ApplyOp =
  | { tool: 'add_node'; input: AddNodeInput }
  | { tool: 'add_arrow'; input: AddArrowInput }
  | { tool: 'update_node'; input: UpdateNodeInput }
  | { tool: 'remove'; input: RemoveInput };

export type ApplyOpsResult = {
  results: Array<{ ok: boolean; tool: ApplyOp['tool']; result?: unknown; error?: string }>;
};

// Mutation discipline (locked decision): update_node and remove refuse to
// touch IDs in userChanges unless force:true. This is the single most
// important UX detail in the brainstorm loop.
function isProtected(store: SceneStore, id: string): boolean {
  return store.peekUserChanges().includes(id);
}

export function addNodeOp(scene: ExcalidrawScene, input: AddNodeInput): {
  scene: ExcalidrawScene;
  result: AddNodeResult;
} {
  const size = input.size ?? { width: 180, height: 80 };
  const position = input.position ?? autoPosition(scene.elements, size);
  const { shape, text } = createNode({ ...input, position, size });
  const newElements = [...scene.elements, shape, ...(text ? [text] : [])];
  return {
    scene: { ...scene, elements: newElements },
    result: { id: shape.id },
  };
}

export function addArrowOp(scene: ExcalidrawScene, input: AddArrowInput): {
  scene: ExcalidrawScene;
  result: AddArrowResult;
  error?: string;
} {
  const from = findShape(scene, input.from_id);
  const to = findShape(scene, input.to_id);
  if (!from || !to) {
    return { scene, result: { id: '' }, error: 'from_id or to_id not found' };
  }
  const { arrow } = createArrow({
    from: shapeBox(from),
    to: shapeBox(to),
    label: input.label,
    strokeColor: input.strokeColor,
  });

  // Update boundElements on source/target so Excalidraw keeps the arrow
  // attached when the shapes are dragged.
  const newElements = scene.elements.map((el) => {
    if (el.id === from.id) return bindArrow(el, arrow.id);
    if (el.id === to.id) return bindArrow(el, arrow.id);
    return el;
  });

  return {
    scene: { ...scene, elements: [...newElements, arrow] },
    result: { id: arrow.id },
  };
}

export function updateNodeOp(
  scene: ExcalidrawScene,
  store: SceneStore,
  input: UpdateNodeInput,
): { scene: ExcalidrawScene; result: UpdateNodeResult } {
  const idx = scene.elements.findIndex((el) => el.id === input.id);
  if (idx === -1) return { scene, result: { ok: false, skipped: 'not_found' } };
  if (!input.force && isProtected(store, input.id)) {
    return { scene, result: { ok: false, skipped: 'protected' } };
  }

  const next = scene.elements.slice();
  const target = { ...next[idx]! };
  if (input.position) {
    target.x = input.position.x;
    target.y = input.position.y;
  }
  if (input.size) {
    target.width = input.size.width;
    target.height = input.size.height;
  }
  if (input.backgroundColor) target.backgroundColor = input.backgroundColor;
  if (input.strokeColor) target.strokeColor = input.strokeColor;
  bumpVersion(target);
  next[idx] = target;

  // Update bound text label if present.
  if (typeof input.label === 'string') {
    const textIdx = next.findIndex((el) => el.containerId === input.id && el.type === 'text');
    if (textIdx !== -1) {
      const t = { ...next[textIdx]! };
      t.text = input.label;
      t.originalText = input.label;
      bumpVersion(t);
      next[textIdx] = t;
    }
  }

  return { scene: { ...scene, elements: next }, result: { ok: true } };
}

export function removeOp(
  scene: ExcalidrawScene,
  store: SceneStore,
  input: RemoveInput,
): { scene: ExcalidrawScene; result: RemoveResult } {
  const idx = scene.elements.findIndex((el) => el.id === input.id);
  if (idx === -1) return { scene, result: { ok: false, skipped: 'not_found' } };
  if (!input.force && isProtected(store, input.id)) {
    return { scene, result: { ok: false, skipped: 'protected' } };
  }
  // Excalidraw treats isDeleted: true as the canonical tombstone; the
  // renderer hides them, but keeping them around preserves history hooks
  // we may add later. We also drop the bound text + any incident arrows.
  const next = scene.elements.map((el) => {
    if (el.id === input.id) return softDelete(el);
    if (el.containerId === input.id) return softDelete(el);
    if (
      el.type === 'arrow' &&
      ((el.startBinding as { elementId?: string } | undefined)?.elementId === input.id ||
        (el.endBinding as { elementId?: string } | undefined)?.elementId === input.id)
    ) {
      return softDelete(el);
    }
    return el;
  });
  return { scene: { ...scene, elements: next }, result: { ok: true } };
}

export function applyOpsOp(
  scene: ExcalidrawScene,
  store: SceneStore,
  ops: ApplyOp[],
): { scene: ExcalidrawScene; result: ApplyOpsResult } {
  const results: ApplyOpsResult['results'] = [];
  let current = scene;
  for (const op of ops) {
    try {
      if (op.tool === 'add_node') {
        const r = addNodeOp(current, op.input);
        current = r.scene;
        results.push({ ok: true, tool: 'add_node', result: r.result });
      } else if (op.tool === 'add_arrow') {
        const r = addArrowOp(current, op.input);
        if (r.error) results.push({ ok: false, tool: 'add_arrow', error: r.error });
        else {
          current = r.scene;
          results.push({ ok: true, tool: 'add_arrow', result: r.result });
        }
      } else if (op.tool === 'update_node') {
        const r = updateNodeOp(current, store, op.input);
        current = r.scene;
        results.push({ ok: r.result.ok, tool: 'update_node', result: r.result });
      } else if (op.tool === 'remove') {
        const r = removeOp(current, store, op.input);
        current = r.scene;
        results.push({ ok: r.result.ok, tool: 'remove', result: r.result });
      }
    } catch (err: unknown) {
      results.push({
        ok: false,
        tool: op.tool,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return { scene: current, result: { results } };
}

function findShape(scene: ExcalidrawScene, id: string): ExcalidrawElement | undefined {
  return scene.elements.find((el) => el.id === id && !el.isDeleted);
}

function shapeBox(el: ExcalidrawElement): ShapeBox {
  return {
    id: el.id,
    x: el.x ?? 0,
    y: el.y ?? 0,
    width: el.width ?? 0,
    height: el.height ?? 0,
  };
}

function bindArrow(el: ExcalidrawElement, arrowId: string): ExcalidrawElement {
  const existing = Array.isArray(el.boundElements) ? (el.boundElements as unknown[]) : [];
  return {
    ...el,
    boundElements: [...existing, { type: 'arrow', id: arrowId }],
  };
}

function softDelete(el: ExcalidrawElement): ExcalidrawElement {
  return bumpVersion({ ...el, isDeleted: true });
}
