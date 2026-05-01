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
    // Phase 2 wires this up. Keep it stubbed so the binary stays usable.
    process.stderr.write('mcp-stdio: not implemented yet (Phase 2)\n');
    process.exit(2);
  }

  const running = await startServer({ filePath: path.resolve(filePath), port });
  process.stdout.write(
    `excalidraw-mcp listening on ${running.http.url}\n  scene: ${running.store.filePath}\n`,
  );

  const shutdown = async () => {
    await running.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  process.stderr.write(`fatal: ${err instanceof Error ? err.stack : String(err)}\n`);
  process.exit(1);
});
