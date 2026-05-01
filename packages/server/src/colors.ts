// Default palette ported from excalidraw-skills/references/colors.md.
// Keys are role names; the MCP `add_node` tool accepts either a role
// string or an explicit { backgroundColor, strokeColor } pair.

export type Palette = { backgroundColor: string; strokeColor: string };

export const PALETTE: Record<string, Palette> = {
  frontend: { backgroundColor: '#a5d8ff', strokeColor: '#1971c2' },
  backend: { backgroundColor: '#d0bfff', strokeColor: '#7048e8' },
  api: { backgroundColor: '#d0bfff', strokeColor: '#7048e8' },
  database: { backgroundColor: '#b2f2bb', strokeColor: '#2f9e44' },
  db: { backgroundColor: '#b2f2bb', strokeColor: '#2f9e44' },
  storage: { backgroundColor: '#ffec99', strokeColor: '#f08c00' },
  ai: { backgroundColor: '#e599f7', strokeColor: '#9c36b5' },
  ml: { backgroundColor: '#e599f7', strokeColor: '#9c36b5' },
  external: { backgroundColor: '#ffc9c9', strokeColor: '#e03131' },
  orchestration: { backgroundColor: '#ffa8a8', strokeColor: '#c92a2a' },
  validation: { backgroundColor: '#ffd8a8', strokeColor: '#e8590c' },
  network: { backgroundColor: '#dee2e6', strokeColor: '#495057' },
  classifier: { backgroundColor: '#99e9f2', strokeColor: '#0c8599' },
  user: { backgroundColor: '#e7f5ff', strokeColor: '#1971c2' },
  queue: { backgroundColor: '#fff3bf', strokeColor: '#fab005' },
  cache: { backgroundColor: '#ffe8cc', strokeColor: '#fd7e14' },
  monitoring: { backgroundColor: '#d3f9d8', strokeColor: '#40c057' },
  default: { backgroundColor: '#ffffff', strokeColor: '#1e1e1e' },
};

export function resolvePalette(input: string | Palette | undefined): Palette {
  if (!input) return PALETTE.default!;
  if (typeof input === 'object') return input;
  const key = input.toLowerCase();
  return PALETTE[key] ?? PALETTE.default!;
}
