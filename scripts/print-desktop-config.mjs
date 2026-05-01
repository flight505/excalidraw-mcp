#!/usr/bin/env node
// Prints a Claude Desktop MCP config snippet for excalidraw-mcp, with
// absolute paths resolved against the current checkout. Run via:
//
//   pnpm bootstrap                          # default scene path
//   pnpm bootstrap -- --file <abs/path>     # custom scene path
//
// Output is JSON on stdout — drop the "excalidraw" entry under
// "mcpServers" in ~/Library/Application Support/Claude/claude_desktop_config.json.
//
// We deliberately point Claude Desktop at `node dist/cli.js`, not at any
// pnpm wrapper. pnpm's `--filter ... exec` chain leaks shell text into
// stdout and breaks the MCP stdio transport (60s timeout, no response).
// The verify-built-bridge harness confirms `node dist/cli.js` keeps
// stdout pristine — see scripts/verify-bridge.mjs.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(repoRoot, 'packages/server/dist/cli.js');

if (!existsSync(cliPath)) {
  process.stderr.write(
    `error: ${cliPath} not found.\n` +
      `       run 'pnpm --filter @excalidraw-mcp/server build' first,\n` +
      `       or use 'pnpm bootstrap' which builds + prints in one go.\n`,
  );
  process.exit(1);
}

const args = process.argv.slice(2);
let scenePath = path.join(process.env.HOME ?? '~', 'scenes/scratch.excalidraw');
let port = '3333';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--file' && args[i + 1]) {
    scenePath = path.resolve(args[++i]);
  } else if (args[i] === '--port' && args[i + 1]) {
    port = args[++i];
  }
}

const nodeBin = process.execPath; // absolute path to the node binary running this script

const snippet = {
  mcpServers: {
    excalidraw: {
      command: nodeBin,
      args: [cliPath, 'mcp-stdio', '--port', port, '--file', scenePath],
    },
  },
};

const isMacOs = process.platform === 'darwin';
const configPath = isMacOs
  ? '~/Library/Application Support/Claude/claude_desktop_config.json'
  : '%APPDATA%\\Claude\\claude_desktop_config.json';

process.stderr.write(
  [
    '',
    `Drop the "excalidraw" entry below under "mcpServers" in:`,
    `  ${configPath}`,
    '',
    'Then quit + relaunch Claude Desktop.',
    '',
  ].join('\n'),
);

process.stdout.write(JSON.stringify(snippet, null, 2) + '\n');
