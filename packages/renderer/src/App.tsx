import { Excalidraw } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import { useEffect, useRef, useState } from 'react';

// The renderer's job is small (per the plan): show whatever the server has,
// PUT debounced edits back, and flash a "Claude is drawing" badge when a
// WS frame arrives with origin: 'claude'. We don't write the file —
// only the server does.

type ExcalidrawAPI = {
  updateScene: (scene: { elements: unknown[]; appState?: Record<string, unknown> }) => void;
  getSceneElements: () => readonly unknown[];
  getAppState: () => Record<string, unknown>;
};

type ScenePush = {
  type: 'scene';
  scene: { elements: unknown[]; appState?: Record<string, unknown> };
  origin?: 'claude' | 'user';
  userChanges?: string[];
};

const DEBOUNCE_MS = 350;
const CLAUDE_BADGE_HOLD_MS = 1500;

export function App() {
  const apiRef = useRef<ExcalidrawAPI | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const debounceRef = useRef<number | null>(null);
  const lastPushedSerialized = useRef<string>('');
  // suppressNextOnChange: when the WS pushes a scene, we updateScene() on the
  // canvas, which Excalidraw reports back as an onChange. We must NOT echo
  // that back to the server. This flag eats exactly one onChange event.
  const suppressOnChange = useRef(false);
  const [claudeActive, setClaudeActive] = useState(false);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const url = new URL('/ws', window.location.origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(url.toString());
    wsRef.current = ws;

    ws.addEventListener('open', () => setConnected(true));
    ws.addEventListener('close', () => setConnected(false));
    ws.addEventListener('message', (ev) => {
      let msg: ScenePush;
      try {
        msg = JSON.parse(ev.data) as ScenePush;
      } catch {
        return;
      }
      if (msg.type !== 'scene' || !apiRef.current) return;

      const serialized = JSON.stringify(msg.scene.elements);
      if (serialized === lastPushedSerialized.current) {
        // This is the echo of our own PUT — skip.
        return;
      }
      lastPushedSerialized.current = serialized;
      suppressOnChange.current = true;
      apiRef.current.updateScene({
        elements: msg.scene.elements,
        appState: msg.scene.appState,
      });

      if (msg.origin === 'claude') {
        setClaudeActive(true);
        window.setTimeout(() => setClaudeActive(false), CLAUDE_BADGE_HOLD_MS);
      }
    });

    return () => ws.close();
  }, []);

  const handleChange = (elements: readonly unknown[], appState: Record<string, unknown>) => {
    if (!wsRef.current) return;
    if (suppressOnChange.current) {
      suppressOnChange.current = false;
      lastPushedSerialized.current = JSON.stringify(elements);
      return;
    }
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      void putScene(elements, appState);
    }, DEBOUNCE_MS);
  };

  const putScene = async (elements: readonly unknown[], appState: Record<string, unknown>) => {
    const body = {
      type: 'excalidraw',
      version: 2,
      source: 'excalidraw-mcp-renderer',
      elements,
      appState: stripVolatileAppState(appState),
      files: {},
    };
    const serialized = JSON.stringify(elements);
    if (serialized === lastPushedSerialized.current) return;
    lastPushedSerialized.current = serialized;
    try {
      await fetch('/scene?origin=user', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch (err) {
      console.error('PUT /scene failed', err);
    }
  };

  return (
    <div style={{ position: 'relative', height: '100%' }}>
      <Excalidraw
        excalidrawAPI={(api) => {
          apiRef.current = api as unknown as ExcalidrawAPI;
          // Expose for the server-side screenshot tool. The render_png
          // path drives the canvas via Playwright and needs to call
          // scrollToContent to fit the diagram before snapshotting.
          (window as unknown as { excalidrawAPI?: unknown }).excalidrawAPI = api;
        }}
        onChange={handleChange as never}
      />
      <Badge connected={connected} claudeActive={claudeActive} />
    </div>
  );
}

function Badge({ connected, claudeActive }: { connected: boolean; claudeActive: boolean }) {
  const text = !connected ? 'disconnected' : claudeActive ? 'Claude is drawing…' : 'connected';
  const color = !connected ? '#e03131' : claudeActive ? '#7048e8' : '#2f9e44';
  return (
    <div
      style={{
        position: 'absolute',
        bottom: 12,
        left: 12,
        padding: '6px 12px',
        borderRadius: 999,
        background: 'rgba(255,255,255,0.92)',
        boxShadow: '0 1px 4px rgba(0,0,0,0.08)',
        font: '12px system-ui',
        color,
        zIndex: 1000,
        pointerEvents: 'none',
      }}
    >
      <span
        style={{
          display: 'inline-block',
          width: 8,
          height: 8,
          borderRadius: '50%',
          background: color,
          marginRight: 6,
          verticalAlign: 'middle',
        }}
      />
      {text}
    </div>
  );
}

// AppState contains transient editor things (selection, cursor, current item
// styling) that we don't want to broadcast as scene mutations. Strip the
// volatile keys before pushing to the server.
const VOLATILE_APP_STATE_KEYS = new Set([
  'selectedElementIds',
  'selectedGroupIds',
  'editingElement',
  'draggingElement',
  'resizingElement',
  'multiElement',
  'cursorButton',
  'currentItemStrokeColor',
  'currentItemBackgroundColor',
  'currentChartType',
  'collaborators',
  'isLoading',
  'errorMessage',
  'toast',
  'pendingImageElementId',
]);

function stripVolatileAppState(appState: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(appState)) {
    if (!VOLATILE_APP_STATE_KEYS.has(k)) out[k] = v;
  }
  return out;
}
