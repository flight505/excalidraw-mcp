import { EventEmitter } from 'node:events';
import { promises as fs } from 'node:fs';
import { diffSceneIds } from './diff.js';
import { detectFormat, readScene, serialize, writeScene } from './file-format.js';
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
  // Fingerprint of the most recent JSON we wrote to disk. When chokidar
  // fires for our own write, the file content matches this and we drop
  // the event. Earlier we used a time window; rapid back-to-back Claude
  // writes could swallow a real user edit caught inside that window.
  private lastWrittenJson = '';

  constructor(public readonly filePath: string) {
    super();
  }

  async init(): Promise<void> {
    const parsed = await readScene(this.filePath);
    if (parsed) {
      this.scene = normalize(parsed);
      this.lastClaudeScene = clone(this.scene);
      // Prime the fingerprint with whatever's already on disk so chokidar's
      // initial event (if any) is recognized as our own state, not a user
      // edit.
      this.lastWrittenJson = serialize(this.scene, detectFormat(this.filePath));
    } else {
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
  // we triggered with our own write — done by content match, not time.
  async onExternalFileChange(): Promise<void> {
    let raw: string;
    try {
      raw = await fs.readFile(this.filePath, 'utf8');
    } catch {
      return;
    }
    if (raw === this.lastWrittenJson) return; // our own echo
    const parsedRaw = await readScene(this.filePath);
    if (!parsedRaw) {
      // Mid-write file or corrupted contents — ignore; chokidar will
      // fire again once the writer finishes.
      return;
    }
    const parsed = normalize(parsedRaw);
    const ids = diffSceneIds(this.scene, parsed);
    if (ids.length === 0) return;
    for (const id of ids) this.pendingUserChanges.add(id);
    this.scene = parsed;
    this.emit('changed', { origin: 'user', userChanges: [...this.pendingUserChanges] });
  }

  private async flushToDisk(): Promise<void> {
    const content = await writeScene(this.filePath, this.scene);
    this.lastWrittenJson = content;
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
