import path from 'node:path';
import { startHttpServer, type HttpServer } from './http.js';
import { SceneStore } from './scene.js';
import { startFileWatcher } from './watcher.js';

export type StartOptions = {
  filePath: string;
  port?: number;
};

export type RunningServer = {
  store: SceneStore;
  http: HttpServer;
  stop: () => Promise<void>;
};

export async function startServer(opts: StartOptions): Promise<RunningServer> {
  const filePath = path.resolve(opts.filePath);
  const store = new SceneStore(filePath);
  await store.init();

  const stopWatcher = startFileWatcher(store);
  const http = await startHttpServer(store, opts.port ?? 0);

  return {
    store,
    http,
    async stop() {
      await stopWatcher();
      await http.close();
    },
  };
}

export { SceneStore } from './scene.js';
export type { ExcalidrawScene, ExcalidrawElement } from './types.js';
