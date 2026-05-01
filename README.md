# excalidraw-mcp

An MCP server that lets Claude co-build Excalidraw diagrams with you in real
time. The server owns a `.excalidraw` file on disk; any tool that reads that
file becomes a valid renderer — a hosted Vite app, VS Code's Excalidraw
extension, or (with the Phase 5 adapter) Obsidian.

The motivating loop: speak (or type) → boxes and arrows appear → drag one →
keep speaking → the agent respects what you moved.

## Install

```bash
pnpm install
pnpm build
```

## Run

After `pnpm bootstrap` (which builds both packages), the server serves
the built renderer itself at `/render/` — no second process needed:

```bash
pnpm bootstrap                                  # one-time build + print desktop config
pnpm server                                     # node packages/server/dist/cli.js
# server:   http://localhost:3333
# renderer: http://localhost:3333/render/
```

If you wired the bridge into Claude Desktop, the renderer is already
served by the bridge's in-process server — just open
`http://localhost:3333/render/`.

Hot-reload dev mode (live edits to renderer code, Vite proxy + HMR):

```bash
pnpm dev:all
# server:   http://localhost:3333
# renderer: http://localhost:5173        ← Vite dev with HMR
```

## Wire into Claude Code / Claude Desktop

```bash
# build + print a Claude Desktop config snippet (absolute paths resolved
# against the current checkout, custom scene path optional):
pnpm bootstrap
pnpm bootstrap -- --file ~/Vaults/Notes/diagrams/system.excalidraw.md

# end-to-end MCP handshake check (initialize, tools/list, tools/call,
# zero non-JSON bytes on stdout):
pnpm verify-bridge
```

Drop the `excalidraw` entry under `mcpServers` in
`~/Library/Application Support/Claude/claude_desktop_config.json`,
then relaunch Claude Desktop.

For Claude Code, the equivalent:

```bash
claude mcp add excalidraw -- node packages/server/dist/cli.js mcp-stdio --port 3333
```

**Don't run the bridge through `pnpm exec`** — pnpm's wrappers can leak
shell text onto stdout, which silently breaks the MCP stdio transport
(client hangs for 60s on initialize, then cancels). `node dist/cli.js`
keeps stdout pristine; `pnpm verify-bridge` regression-tests this on
every server change.

`mcp-stdio` reuses the running server on `--port`; if nothing is
listening it spins one up in-process.

## Tools

| Tool | Returns | Notes |
|---|---|---|
| `get_scene` | `{scene, userChanges}` | Reading clears `userChanges` |
| `add_node` | `{id}` | `{label, type, role, position?, size?, ...}`. Auto-positions |
| `add_arrow` | `{id}` | `{from_id, to_id, label?, strokeColor?}`. Elbow-routed |
| `update_node` | `{ok, skipped?}` | Refuses ids in `userChanges` unless `force: true` |
| `remove` | `{ok, skipped?}` | Same protection |
| `apply_ops` | `{results[]}` | Batch any of the above in one round trip |
| `render_png` | `image` content block | PNG screenshot of the rendered scene. Use this after writes to *see* what you produced — judge layout, overlaps, alignment — instead of reasoning from coordinates. Cold ~1.3s, warm ~330ms. |

## Validate the loop

```bash
# Mechanical loop (no browser): apply_ops, file edit → userChanges,
# Claude write preserves dragged position, mutation discipline, …
cd packages/server
pnpm exec tsx src/loop-validation.ts             # .excalidraw       → 7/7
pnpm exec tsx src/loop-validation.ts --obsidian  # .excalidraw.md    → 7/7

# Renderer canvas drag (headless Chromium):
pnpm dev:all                                     # in another terminal
cd packages/renderer
pnpm exec playwright install chromium            # one-time
pnpm test:canvas-drag                            # → 5/5
```

The canvas drag test seeds a known-position rectangle via the HTTP tool
API, opens the renderer in headless Chromium, dispatches a real pointer
drag on the Excalidraw canvas, and asserts the server's scene reflects
the gesture (Δx/Δy within tolerance, dragged id appears in
`userChanges`). Closes the gap between Phase 3's static checks and the
actual user-edit path.

## How the architecture hangs together

Three load-bearing decisions (from `plan.md`):

1. **Local Node server, not a Cloudflare Worker.** Local file access requires
   a local server; that's what makes the file pluggable as a canvas.
2. **The `.excalidraw` file is the canvas protocol, not WebSocket.** Any tool
   that reads the file becomes a renderer for free.
3. **One always-on HTTP server; MCP is a thin stdio bridge.** Server is the
   single source of truth. The bridge translates MCP frames to HTTP calls.

### Mutation discipline (the brainstorm-loop UX)

`update_node` and `remove` refuse to touch ids that appear in `userChanges`
unless the caller passes `force: true`. `userChanges` is the set of element
ids the user has touched (via the renderer or any external editor) since
the last Claude write. The buffer clears the moment Claude reads it via
`get_scene`. This is the single most important UX detail in the project —
it's what makes the loop feel collaborative instead of stomp-y.

### File-watcher echo suppression

When the server writes the `.excalidraw` file, chokidar fires a change
event for that very write. We suppress it by content fingerprint (compare
the freshly-read file to the JSON we just wrote), not by time window —
back-to-back Claude writes inside a time window can swallow real user
edits and break the loop.

## External editors

The server picks the file format from the extension:

- `*.excalidraw` → raw Excalidraw JSON. Native to VS Code's Excalidraw
  extension, the desktop Excalidraw app, and excalidraw.com.
- `*.excalidraw.md` → Obsidian Excalidraw plugin envelope (YAML
  frontmatter + `# Drawing` section with a fenced JSON block).

```bash
# Point the server at a file inside an Obsidian vault:
pnpm dev -- --file ~/Vaults/Notes/diagrams/system.excalidraw.md
```

The Phase 4 mechanical loop validates both formats:

```bash
cd packages/server
pnpm exec tsx src/loop-validation.ts             # .excalidraw
pnpm exec tsx src/loop-validation.ts --obsidian  # .excalidraw.md
```

Both report `7/7 passed`.

**Caveat:** the Obsidian envelope is round-trip tested but not yet
driven inside the actual Obsidian Excalidraw plugin. The plugin's
optional LZ-style "compressed-json" format isn't supported — keep
drawings in the plain JSON form until that's added.

## Sonic Phase 8.5 (sketch, not built)

Sonic's voice agent will reach this server through Sonic's own MCP client,
not the Anthropic Connector. Two integration shapes are open:

- **Server runs always-on**, Sonic spawns the bridge via `mcp-stdio` per
  conversation. Lowest latency; same as Claude Code today.
- **Sonic spawns the server** with a configurable `--file` pointing at a
  user-chosen vault path. Cleaner lifecycle; one process per session.

Either way the contract is: file path in, MCP tools out. Nothing in this
repo encodes Sonic-specific behaviour.

## Repo layout

```
packages/
  server/           HTTP+WS service, MCP stdio bridge, scene store, diff engine
    src/
      cli.ts        excalidraw-mcp serve|mcp-stdio
      scene.ts      single source of truth + lastClaudeScene snapshot
      diff.ts       id-based, version-aware diff
      watcher.ts    chokidar wrapper
      http.ts       Hono routes + WS upgrade on the same port
      mcp.ts        @modelcontextprotocol/sdk tool registrations
      tools.ts      add_node / add_arrow / update_node / remove / apply_ops
      arrows.ts     edge calc + elbow routing (ported from excalidraw-skills)
      colors.ts     palette by role
      elements.ts   Excalidraw element factories (rect, ellipse, text, arrow)
      layout.ts     auto-position when caller doesn't supply one
      loop-validation.ts  Phase 4 mechanical proof
  renderer/         Vite + React, embeds @excalidraw/excalidraw
    src/App.tsx     WS subscribe → updateScene; debounced PUT on edit
```

See `plan.md` for the full project spec.
