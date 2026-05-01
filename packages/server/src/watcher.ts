import chokidar from 'chokidar';
import type { SceneStore } from './scene.js';

export function startFileWatcher(store: SceneStore): () => Promise<void> {
  const watcher = chokidar.watch(store.filePath, {
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 50 },
  });

  const onChange = () => {
    void store.onExternalFileChange();
  };

  watcher.on('change', onChange);
  watcher.on('add', onChange);

  return async () => {
    await watcher.close();
  };
}
