import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const SERVER_PORT = process.env.EXCALIDRAW_PORT ?? '3333';

// `base: '/render/'` for builds so the production bundle works when the
// server mounts the dist at /render. Dev keeps base='/' so localhost:5173
// is the renderer root (and the proxy still talks to the backend).
export default defineConfig(({ command }) => ({
  plugins: [react()],
  base: command === 'build' ? '/render/' : '/',
  server: {
    port: 5173,
    proxy: {
      '/scene': `http://localhost:${SERVER_PORT}`,
      '/tools': `http://localhost:${SERVER_PORT}`,
      '/health': `http://localhost:${SERVER_PORT}`,
      '/ws': {
        target: `ws://localhost:${SERVER_PORT}`,
        ws: true,
      },
    },
  },
}));
