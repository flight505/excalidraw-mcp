import { randomUUID } from 'node:crypto';
import { resolvePalette, type Palette } from './colors.js';
import type { ExcalidrawElement } from './types.js';

// Excalidraw element factories. We populate the fields the renderer cares
// about; missing fields are filled with Excalidraw's documented defaults.

export type ShapeType = 'rectangle' | 'ellipse' | 'diamond';

export type CreateNodeInput = {
  label?: string;
  type?: ShapeType;
  role?: string;
  position?: { x: number; y: number };
  size?: { width: number; height: number };
  backgroundColor?: string;
  strokeColor?: string;
};

const DEFAULT_SIZE = { width: 180, height: 80 };

export function createNode(input: CreateNodeInput): {
  shape: ExcalidrawElement;
  text?: ExcalidrawElement;
} {
  const id = randomUUID();
  const type: ShapeType = input.type ?? 'rectangle';
  const palette = resolvePaletteFor(input);
  const size = input.size ?? DEFAULT_SIZE;
  const position = input.position ?? { x: 100, y: 100 };
  const seed = randomSeed();

  const shape: ExcalidrawElement = {
    id,
    type,
    x: position.x,
    y: position.y,
    width: size.width,
    height: size.height,
    angle: 0,
    strokeColor: palette.strokeColor,
    backgroundColor: palette.backgroundColor,
    fillStyle: 'solid',
    strokeWidth: 2,
    strokeStyle: 'solid',
    roughness: 1,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: type === 'rectangle' ? { type: 3 } : null,
    seed,
    version: 1,
    versionNonce: randomSeed(),
    isDeleted: false,
    boundElements: input.label ? [{ type: 'text', id: `${id}-text` }] : [],
    updated: Date.now(),
    link: null,
    locked: false,
  };

  if (!input.label) return { shape };

  const text: ExcalidrawElement = {
    id: `${id}-text`,
    type: 'text',
    x: position.x,
    y: position.y + size.height / 2 - 10,
    width: size.width,
    height: 20,
    angle: 0,
    strokeColor: palette.strokeColor,
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 1,
    strokeStyle: 'solid',
    roughness: 1,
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
    fontSize: 16,
    fontFamily: 1,
    text: input.label,
    textAlign: 'center',
    verticalAlign: 'middle',
    containerId: id,
    originalText: input.label,
    lineHeight: 1.25,
    autoResize: true,
  };

  return { shape, text };
}

function resolvePaletteFor(input: CreateNodeInput): Palette {
  if (input.backgroundColor && input.strokeColor) {
    return { backgroundColor: input.backgroundColor, strokeColor: input.strokeColor };
  }
  return resolvePalette(input.role);
}

export function randomSeed(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

// Bump version + versionNonce on any element mutation so the diff engine
// (and the renderer) treats it as changed.
export function bumpVersion(el: ExcalidrawElement): ExcalidrawElement {
  el.version = (el.version ?? 1) + 1;
  el.versionNonce = randomSeed();
  el.updated = Date.now();
  return el;
}
