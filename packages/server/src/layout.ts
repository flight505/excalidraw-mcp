import type { ExcalidrawElement } from './types.js';

// Auto-position when the caller doesn't provide one. Place the new node
// to the right of the rightmost existing element, or in the top-left if
// the canvas is empty. Keeps the brainstorm UX flowing without fighting
// the user's layout.
export function autoPosition(
  existing: ExcalidrawElement[],
  size: { width: number; height: number },
): { x: number; y: number } {
  const placeable = existing.filter(
    (el) => !el.isDeleted && el.type !== 'arrow' && el.type !== 'text',
  );
  if (placeable.length === 0) return { x: 100, y: 100 };

  let maxRight = 0;
  let topRow = Infinity;
  for (const el of placeable) {
    const right = (el.x ?? 0) + (el.width ?? 0);
    if (right > maxRight) maxRight = right;
    if ((el.y ?? 0) < topRow) topRow = el.y ?? 0;
  }

  const x = maxRight + 60;
  const y = topRow === Infinity ? 100 : topRow;

  // Wrap to a new row after ~5 columns to avoid an infinite horizontal
  // strip. Caller can always pass an explicit position to override.
  if (x > 1400) return { x: 100, y: y + size.height + 80 };
  return { x, y };
}
