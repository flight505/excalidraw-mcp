import { randomUUID } from 'node:crypto';
import { randomSeed } from './elements.js';
import type { ExcalidrawElement } from './types.js';

// Arrow routing ported from excalidraw-skills/references/arrows.md.
// Two responsibilities here:
//   1) pick edges so the arrow exits the closer side of `from` and enters
//      the closer side of `to`,
//   2) compute relative `points` so the arrow is elbow-routed, not curved.

export type Edge = 'top' | 'bottom' | 'left' | 'right';

export type ShapeBox = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

export function getEdgePoint(shape: ShapeBox, edge: Edge): { x: number; y: number } {
  switch (edge) {
    case 'top':
      return { x: shape.x + shape.width / 2, y: shape.y };
    case 'bottom':
      return { x: shape.x + shape.width / 2, y: shape.y + shape.height };
    case 'left':
      return { x: shape.x, y: shape.y + shape.height / 2 };
    case 'right':
      return { x: shape.x + shape.width, y: shape.y + shape.height / 2 };
  }
}

// Pick the pair of edges that minimizes path length while preferring the
// natural reading flow (top-to-bottom, left-to-right). Centers-based
// heuristic: source faces the side of `to` that's furthest along the
// dominant axis.
export function pickEdges(from: ShapeBox, to: ShapeBox): { source: Edge; target: Edge } {
  const fromCx = from.x + from.width / 2;
  const fromCy = from.y + from.height / 2;
  const toCx = to.x + to.width / 2;
  const toCy = to.y + to.height / 2;
  const dx = toCx - fromCx;
  const dy = toCy - fromCy;

  if (Math.abs(dy) >= Math.abs(dx)) {
    return dy >= 0
      ? { source: 'bottom', target: 'top' }
      : { source: 'top', target: 'bottom' };
  }
  return dx >= 0
    ? { source: 'right', target: 'left' }
    : { source: 'left', target: 'right' };
}

// Returns relative `points`, anchored at (0,0) which means the arrow's
// (x,y) should be the source edge point.
export function routePoints(
  source: { x: number; y: number },
  target: { x: number; y: number },
  edges: { source: Edge; target: Edge },
): number[][] {
  const dx = target.x - source.x;
  const dy = target.y - source.y;

  // Aligned shortcuts.
  if (edges.source === 'bottom' && edges.target === 'top') {
    if (Math.abs(dx) < 10) return [[0, 0], [0, dy]];
    return [[0, 0], [0, dy / 2], [dx, dy / 2], [dx, dy]];
  }
  if (edges.source === 'top' && edges.target === 'bottom') {
    if (Math.abs(dx) < 10) return [[0, 0], [0, dy]];
    return [[0, 0], [0, dy / 2], [dx, dy / 2], [dx, dy]];
  }
  if (edges.source === 'right' && edges.target === 'left') {
    if (Math.abs(dy) < 10) return [[0, 0], [dx, 0]];
    return [[0, 0], [dx / 2, 0], [dx / 2, dy], [dx, dy]];
  }
  if (edges.source === 'left' && edges.target === 'right') {
    if (Math.abs(dy) < 10) return [[0, 0], [dx, 0]];
    return [[0, 0], [dx / 2, 0], [dx / 2, dy], [dx, dy]];
  }

  // Same-edge → U-turn with clearance.
  const clearance = 50;
  if (edges.source === edges.target) {
    if (edges.source === 'right') {
      return [[0, 0], [clearance, 0], [clearance, dy], [dx, dy]];
    }
    if (edges.source === 'left') {
      return [[0, 0], [-clearance, 0], [-clearance, dy], [dx, dy]];
    }
    if (edges.source === 'bottom') {
      return [[0, 0], [0, clearance], [dx, clearance], [dx, dy]];
    }
    return [[0, 0], [0, -clearance], [dx, -clearance], [dx, dy]];
  }

  // Mixed (e.g. bottom→right): single corner.
  return [[0, 0], [dx, 0], [dx, dy]];
}

export type CreateArrowInput = {
  from: ShapeBox;
  to: ShapeBox;
  label?: string;
  strokeColor?: string;
};

export function createArrow(input: CreateArrowInput): {
  arrow: ExcalidrawElement;
  bindings: { sourceId: string; arrowId: string; targetId: string };
} {
  const id = randomUUID();
  const edges = pickEdges(input.from, input.to);
  const sourcePt = getEdgePoint(input.from, edges.source);
  const targetPt = getEdgePoint(input.to, edges.target);
  const points = routePoints(sourcePt, targetPt, edges);

  const xs = points.map((p) => p[0]!);
  const ys = points.map((p) => p[1]!);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const width = Math.max(...xs) - minX;
  const height = Math.max(...ys) - minY;

  const arrow: ExcalidrawElement = {
    id,
    type: 'arrow',
    x: sourcePt.x,
    y: sourcePt.y,
    width,
    height,
    angle: 0,
    strokeColor: input.strokeColor ?? '#1e1e1e',
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 2,
    strokeStyle: 'solid',
    roughness: 0,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: null,
    seed: randomSeed(),
    version: 1,
    versionNonce: randomSeed(),
    isDeleted: false,
    boundElements: [],
    updated: Date.now(),
    link: null,
    locked: false,
    points,
    lastCommittedPoint: null,
    startBinding: {
      elementId: input.from.id,
      focus: 0,
      gap: 1,
      fixedPoint: fixedPointFor(edges.source),
    },
    endBinding: {
      elementId: input.to.id,
      focus: 0,
      gap: 1,
      fixedPoint: fixedPointFor(edges.target),
    },
    startArrowhead: null,
    endArrowhead: 'arrow',
    elbowed: true,
  };

  return {
    arrow,
    bindings: { sourceId: input.from.id, arrowId: id, targetId: input.to.id },
  };
}

function fixedPointFor(edge: Edge): [number, number] {
  switch (edge) {
    case 'top':
      return [0.5, 0];
    case 'bottom':
      return [0.5, 1];
    case 'left':
      return [0, 0.5];
    case 'right':
      return [1, 0.5];
  }
}
