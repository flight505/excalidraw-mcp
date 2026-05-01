import { promises as fs, createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Hono } from 'hono';

// Serve the built renderer at /render. Resolved against this module's
// location, not cwd — the bridge can be spawned from anywhere (Claude
// Desktop's spawned environment has an unpredictable cwd) and the
// static path still has to work.

const HERE = path.dirname(fileURLToPath(import.meta.url));
// dist/render-static.js → ../../renderer/dist
// (in dev with tsx, src/render-static.ts → ../../renderer/dist; same path
// because the renderer is published once into packages/renderer/dist.)
const RENDERER_DIST = path.resolve(HERE, '../../renderer/dist');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
};

export type RenderMountStatus =
  | { mounted: true; root: string }
  | { mounted: false; reason: string };

export async function mountRenderer(app: Hono): Promise<RenderMountStatus> {
  const indexPath = path.join(RENDERER_DIST, 'index.html');
  try {
    await fs.access(indexPath);
  } catch {
    return {
      mounted: false,
      reason: `renderer dist not found at ${RENDERER_DIST} — run 'pnpm bootstrap' to build it`,
    };
  }

  app.get('/render', (c) => c.redirect('/render/'));

  app.get('/render/*', async (c) => {
    const url = new URL(c.req.url);
    let rel = url.pathname.replace(/^\/render\/?/, '');
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';

    // Resolve and clamp inside the renderer dist — guards against
    // .. traversal even though the dist is harmless content.
    const target = path.normalize(path.join(RENDERER_DIST, rel));
    if (!target.startsWith(RENDERER_DIST + path.sep) && target !== RENDERER_DIST) {
      return c.text('forbidden', 403);
    }

    let stat;
    try {
      stat = await fs.stat(target);
    } catch {
      return c.text('not found', 404);
    }
    if (!stat.isFile()) return c.text('not found', 404);

    const ext = path.extname(target).toLowerCase();
    const mime = MIME[ext] ?? 'application/octet-stream';
    const stream = createReadStream(target);

    return new Response(stream as unknown as ReadableStream, {
      status: 200,
      headers: {
        'content-type': mime,
        'content-length': String(stat.size),
        // Vite's hashed assets are immutable; index.html should always
        // re-fetch (so a fresh build picks up new entry filenames).
        'cache-control':
          path.basename(target) === 'index.html'
            ? 'no-cache'
            : 'public, max-age=31536000, immutable',
      },
    });
  });

  return { mounted: true, root: RENDERER_DIST };
}
