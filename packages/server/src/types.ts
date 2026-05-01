// Excalidraw scene types — kept loose. Excalidraw owns the canonical schema;
// we don't re-validate every field, only what the diff engine needs.

export type ExcalidrawElement = {
  id: string;
  type: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  // Excalidraw bumps `version` and `versionNonce` on every mutation. We use
  // those to detect "this element changed" without a deep equality check.
  version?: number;
  versionNonce?: number;
  isDeleted?: boolean;
  [key: string]: unknown;
};

export type ExcalidrawScene = {
  type: 'excalidraw';
  version: number;
  source: string;
  elements: ExcalidrawElement[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
};

export type SceneSnapshot = {
  scene: ExcalidrawScene;
  // IDs the user (renderer or external editor) has touched since Claude's
  // last write. Cleared after Claude reads it once via get_scene.
  userChanges: string[];
};

export const EMPTY_SCENE: ExcalidrawScene = {
  type: 'excalidraw',
  version: 2,
  source: 'excalidraw-mcp',
  elements: [],
  appState: {
    viewBackgroundColor: '#ffffff',
    gridSize: null,
  },
  files: {},
};

export type WriteOrigin = 'claude' | 'user';
