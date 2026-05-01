import { serve, type ServerType } from '@hono/node-server';
import { Hono } from 'hono';
import { WebSocketServer, type WebSocket } from 'ws';
import type { IncomingMessage } from 'node:http';
import { mountRenderer, type RenderMountStatus } from './render-static.js';
import { captureScene, shutdownScreenshot } from './screenshot.js';
import type { SceneStore } from './scene.js';
import type { ExcalidrawScene } from './types.js';
import {
  addArrowOp,
  addNodeOp,
  applyOpsOp,
  removeOp,
  updateNodeOp,
  type AddArrowInput,
  type AddNodeInput,
  type ApplyOp,
  type RemoveInput,
  type UpdateNodeInput,
} from './tools.js';

export type HttpServer = {
  port: number;
  url: string;
  renderer: RenderMountStatus;
  close: () => Promise<void>;
};

export async function startHttpServer(store: SceneStore, port = 0): Promise<HttpServer> {
  const app = new Hono();
  const renderer = await mountRenderer(app);

  app.get('/health', (c) => c.json({ ok: true }));

  // GET /scene — returns scene + userChanges, then clears the buffer.
  app.get('/scene', (c) => {
    const snapshot = store.consumeSnapshot();
    return c.json(snapshot);
  });

  // PUT /scene — full replace. Default origin is "user" (renderer-style
  // edit); MCP bridge passes ?origin=claude on its writes.
  app.put('/scene', async (c) => {
    const origin = c.req.query('origin') === 'claude' ? 'claude' : 'user';
    const body = (await c.req.json()) as ExcalidrawScene;
    await store.setScene(body, origin);
    return c.json({ ok: true });
  });

  // High-level tool endpoints. All apply Claude-origin writes — these
  // endpoints are the surface that the MCP bridge translates into.
  app.post('/tools/add_node', async (c) => {
    const input = (await c.req.json()) as AddNodeInput;
    const { scene, result } = addNodeOp(store.getScene(), input);
    await store.setScene(scene, 'claude');
    return c.json(result);
  });

  app.post('/tools/add_arrow', async (c) => {
    const input = (await c.req.json()) as AddArrowInput;
    const { scene, result, error } = addArrowOp(store.getScene(), input);
    if (error) return c.json({ error }, 400);
    await store.setScene(scene, 'claude');
    return c.json(result);
  });

  app.post('/tools/update_node', async (c) => {
    const input = (await c.req.json()) as UpdateNodeInput;
    const { scene, result } = updateNodeOp(store.getScene(), store, input);
    if (result.ok) await store.setScene(scene, 'claude');
    return c.json(result);
  });

  app.post('/tools/remove', async (c) => {
    const input = (await c.req.json()) as RemoveInput;
    const { scene, result } = removeOp(store.getScene(), store, input);
    if (result.ok) await store.setScene(scene, 'claude');
    return c.json(result);
  });

  app.post('/tools/apply_ops', async (c) => {
    const input = (await c.req.json()) as { ops: ApplyOp[] };
    const { scene, result } = applyOpsOp(store.getScene(), store, input.ops);
    await store.setScene(scene, 'claude');
    return c.json(result);
  });

  // PNG screenshot of the rendered scene. The endpoint determines the
  // renderer base URL from the incoming request — works whether the
  // server is bound to localhost or a custom port.
  app.post('/tools/render_png', async (c) => {
    const baseUrl = new URL(c.req.url).origin;
    const body = (await c.req.json().catch(() => ({}))) as {
      viewport?: { width: number; height: number };
      fit?: boolean;
    };
    try {
      const result = await captureScene({
        baseUrl,
        viewport: body.viewport,
        fit: body.fit,
      });
      return c.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: `render_png failed: ${message}` }, 500);
    }
  });

  const server: ServerType = serve({ fetch: app.fetch, port });
  await once(server, 'listening');
  const address = server.address();
  const boundPort = typeof address === 'object' && address ? address.port : port;

  // WebSocket upgrade is handled by attaching a `ws` server to the same
  // underlying http.Server that Hono's node adapter created. This keeps a
  // single port and avoids a separate ws process.
  const wss = new WebSocketServer({ noServer: true });
  const sockets = new Set<WebSocket>();

  server.on('upgrade', (req: IncomingMessage, socket, head) => {
    if (!req.url || !req.url.startsWith('/ws')) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      sockets.add(ws);
      ws.on('close', () => sockets.delete(ws));
      // Send the current scene so the client doesn't need a separate fetch.
      ws.send(JSON.stringify({ type: 'scene', scene: store.getScene() }));
    });
  });

  const onSceneChanged = (evt: { origin: 'claude' | 'user'; userChanges: string[] }) => {
    const payload = JSON.stringify({
      type: 'scene',
      scene: store.getScene(),
      origin: evt.origin,
      userChanges: evt.userChanges,
    });
    for (const ws of sockets) {
      if (ws.readyState === ws.OPEN) ws.send(payload);
    }
  };
  store.on('changed', onSceneChanged);

  return {
    port: boundPort,
    url: `http://localhost:${boundPort}`,
    renderer,
    async close() {
      store.off('changed', onSceneChanged);
      for (const ws of sockets) ws.close();
      wss.close();
      await shutdownScreenshot();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function once(emitter: { once: (ev: string, fn: () => void) => void }, event: string): Promise<void> {
  return new Promise((resolve) => emitter.once(event, () => resolve()));
}
