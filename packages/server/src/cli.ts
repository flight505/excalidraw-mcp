#!/usr/bin/env node
import path from 'node:path';
import { startServer } from './index.js';

type ParsedArgs = {
  command: 'serve' | 'mcp-stdio' | 'help';
  filePath: string;
  port: number;
};

function parseArgs(argv: string[]): ParsedArgs {
  const args = argv.slice(2);
  let command: ParsedArgs['command'] = 'serve';
  if (args[0] && !args[0].startsWith('--')) {
    if (args[0] === 'serve' || args[0] === 'mcp-stdio' || args[0] === 'help') {
      command = args[0];
      args.shift();
    }
  }
  let filePath = process.env.EXCALIDRAW_FILE ?? './scene.excalidraw';
  let port = Number(process.env.EXCALIDRAW_PORT ?? 3333);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--file' && args[i + 1]) {
      filePath = args[i + 1] as string;
      i++;
    } else if (arg === '--port' && args[i + 1]) {
      port = Number(args[i + 1]);
      i++;
    }
  }
  return { command, filePath, port };
}

async function main() {
  const { command, filePath, port } = parseArgs(process.argv);

  if (command === 'help') {
    process.stdout.write(
      [
        'excalidraw-mcp — co-build Excalidraw diagrams with Claude',
        '',
        'Usage:',
        '  excalidraw-mcp serve [--file <path>] [--port <n>]',
        '  excalidraw-mcp mcp-stdio [--file <path>] [--port <n>]',
        '',
        'Env: EXCALIDRAW_FILE, EXCALIDRAW_PORT',
        '',
      ].join('\n'),
    );
    return;
  }

  if (command === 'mcp-stdio') {
    // Try a running server first; auto-start one in-process if nothing is
    // there. Either way the MCP bridge talks HTTP to a single source of
    // truth — matching the architecture decision.
    const baseUrl = await ensureServer({ filePath: path.resolve(filePath), port });
    const { startMcpBridge } = await import('./mcp.js');
    await startMcpBridge({ baseUrl });
    return;
  }

  const running = await startServer({ filePath: path.resolve(filePath), port });
  const lines = [
    `excalidraw-mcp listening on ${running.http.url}`,
    `  scene:    ${running.store.filePath}`,
    running.http.renderer.mounted
      ? `  renderer: ${running.http.url}/render/`
      : `  renderer: ${running.http.renderer.reason}`,
  ];
  process.stdout.write(lines.join('\n') + '\n');

  const shutdown = async () => {
    await running.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

async function ensureServer(opts: { filePath: string; port: number }): Promise<string> {
  const candidate = `http://localhost:${opts.port}`;
  if (await isServerUp(candidate)) return candidate;
  const running = await startServer(opts);
  // The MCP bridge runs in the same process; let SIGTERM tear both down.
  const shutdown = async () => {
    await running.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  // stderr only — stdout is the MCP transport.
  const rendererLine = running.http.renderer.mounted
    ? `  renderer: ${running.http.url}/render/`
    : `  renderer: ${running.http.renderer.reason}`;
  process.stderr.write(
    [
      `excalidraw-mcp: spawned in-process server at ${running.http.url}`,
      `  scene:    ${running.store.filePath}`,
      rendererLine,
    ].join('\n') + '\n',
  );
  return running.http.url;
}

async function isServerUp(url: string): Promise<boolean> {
  try {
    const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(500) });
    return res.ok;
  } catch {
    return false;
  }
}

main().catch((err) => {
  process.stderr.write(`fatal: ${err instanceof Error ? err.stack : String(err)}\n`);
  process.exit(1);
});
