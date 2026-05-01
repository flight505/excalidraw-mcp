import { EventEmitter } from 'node:events';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { diffSceneIds } from './diff.js';
import { EMPTY_SCENE, type ExcalidrawScene, type WriteOrigin } from './types.js';

// Single scene per server instance (locked decision #4). The store is the
// source of truth — both the file mirror and any WS push originate here.

export type SceneStoreEvents = {
  changed: [{ origin: WriteOrigin; userChanges: string[] }];
};

export class SceneStore extends EventEmitter<SceneStoreEvents> {
  private scene: ExcalidrawScene = clone(EMPTY_SCENE);
  // `lastClaudeScene` is the snapshot taken after each Claude-origin write.
  // Any element id that diverges between this snapshot and the live scene
  // is reported as a userChange.
  private lastClaudeScene: ExcalidrawScene = clone(EMPTY_SCENE);
  private pendingUserChanges = new Set<string>();
  // Set briefly when *we* write the file, so the file watcher's resulting
  // event doesn't loop back as a phantom user edit.
  private suppressFileEventUntil = 0;

  constructor(public readonly filePath: string) {
    super();
  }

  async init(): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as ExcalidrawScene;
      this.scene = normalize(parsed);
      this.lastClaudeScene = clone(this.scene);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      await this.flushToDisk();
    }
  }

  getScene(): ExcalidrawScene {
    return this.scene;
  }

  // Returned to MCP/HTTP callers. Reading clears the userChanges buffer
  // (locked decision: clear-after-read; multi-turn accumulation is a
  // future "userPinned" feature, not v1).
  consumeSnapshot(): { scene: ExcalidrawScene; userChanges: string[] } {
    const userChanges = [...this.pendingUserChanges];
    this.pendingUserChanges.clear();
    return { scene: this.scene, userChanges };
  }

  peekUserChanges(): string[] {
    return [...this.pendingUserChanges];
  }

  // Replace the scene entirely. `origin` decides whether the edit becomes
  // a userChange or rebases the lastClaudeScene snapshot.
  async setScene(next: ExcalidrawScene, origin: WriteOrigin): Promise<void> {
    const normalized = normalize(next);
    if (origin === 'user') {
      const ids = diffSceneIds(this.lastClaudeScene, normalized);
      for (const id of ids) this.pendingUserChanges.add(id);
    } else {
      this.lastClaudeScene = clone(normalized);
      // Claude's write replaces the world — anything the user changed
      // since the last Claude turn has now been observed (or overwritten).
      this.pendingUserChanges.clear();
    }
    this.scene = normalized;
    await this.flushToDisk();
    this.emit('changed', { origin, userChanges: [...this.pendingUserChanges] });
  }

  // Called by the file watcher. Distinct from setScene() because we need
  // to re-read the file ourselves and we must ignore the watcher event
  // we triggered with our own write.
  async onExternalFileChange(): Promise<void> {
    if (Date.now() < this.suppressFileEventUntil) return;
    let raw: string;
    try {
      raw = await fs.readFile(this.filePath, 'utf8');
    } catch {
      return;
    }
    let parsed: ExcalidrawScene;
    try {
      parsed = normalize(JSON.parse(raw) as ExcalidrawScene);
    } catch {
      // Mid-write file or corrupted JSON — ignore; chokidar will fire
      // again once the writer finishes.
      return;
    }
    const ids = diffSceneIds(this.scene, parsed);
    if (ids.length === 0) return;
    for (const id of ids) this.pendingUserChanges.add(id);
    this.scene = parsed;
    this.emit('changed', { origin: 'user', userChanges: [...this.pendingUserChanges] });
  }

  private async flushToDisk(): Promise<void> {
    // Suppress watcher echo for ~750ms — covers fs delays on macOS.
    this.suppressFileEventUntil = Date.now() + 750;
    const json = JSON.stringify(this.scene, null, 2);
    await fs.writeFile(this.filePath, json, 'utf8');
  }
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function normalize(scene: Partial<ExcalidrawScene>): ExcalidrawScene {
  return {
    type: 'excalidraw',
    version: scene.version ?? 2,
    source: scene.source ?? 'excalidraw-mcp',
    elements: Array.isArray(scene.elements) ? scene.elements : [],
    appState: scene.appState && typeof scene.appState === 'object' ? scene.appState : {},
    files: scene.files && typeof scene.files === 'object' ? scene.files : {},
  };
}
