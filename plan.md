# excalidraw-mcp — Project Spec

Status: locked, pre-implementation. This document is the brief for Phase 1
work. Do not start coding until this has been read end-to-end.

---

## What this is

An MCP server that lets Claude (in any MCP-aware client) co-build Excalidraw
diagrams with a human in real time. The human watches and edits the canvas
through a renderer of their choice — a hosted Vite app for v1, eventually
Obsidian or VS Code's Excalidraw extension. The server owns the scene state
and a `.excalidraw` file on disk; the file is the integration surface between
the server and any external renderer.

The motivating use case is voice brainstorming: speak to an agent (Sonic,
Claude Code, Antigravity, etc.) → see boxes and arrows appear → drag one →
keep speaking → agent respects what you moved.

## Why this shape (read before reorganizing)

Three design choices look arbitrary but are load-bearing:

1. **Local Node server, not Cloudflare Worker.** The Anthropic MCP Connector
   path requires a public-internet HTTPS server. That rules out writing to
   files in the user's Obsidian vault or local repo. Pluggable canvas =
   local file = local server. Sonic will reach this server through Phase 8.5
   (its own MCP client work), not through the cloud Connector.

2. **File is the canvas protocol, not WebSocket.** No existing canvas tool
   speaks MCP. Making the file the integration surface means any tool that
   reads `.excalidraw` becomes a valid renderer for free — Obsidian (with
   format adapter), VS Code Excalidraw extension, excalidraw.com via paste,
   future tools we don't know about yet.

3. **Single always-on HTTP server, MCP is a thin stdio bridge.** The server
   is the source of truth. The MCP transport (`mcp-stdio` subcommand)
   translates MCP frames to HTTP calls against the same running server. This
   means the renderer, the MCP bridge, and the file watcher all see the same
   scene without IPC gymnastics.

If a future change feels like it would simplify by undoing one of these,
re-read this section first.

---

## Locked decisions

| # | Decision | Reasoning |
|---|---|---|
| 1 | Package name `excalidraw-mcp` | Boring; rename later if it ships |
| 2 | Day-1 file format: `.excalidraw` JSON only | Obsidian's `.excalidraw.md` envelope is a serialization adapter, deferred to Phase 5 |
| 3 | Element identity: Excalidraw's native UUIDs, returned to the caller on every `add_*` | Avoids a parallel naming layer; Claude tracks IDs or re-finds via `get_scene` |
| 4 | Single scene per server instance in v1 | Multi-scene means WS routing + room IDs; defer until needed |
| 5 | Renderer is read + edit + render, no custom UI on top of `<Excalidraw>` | Excalidraw's editor is the editor. We're the host |
| 6 | "Claude is drawing" indicator in the renderer | Cheap, big UX payoff for the brainstorm loop |

---

## Architecture

```
┌────────────────┐       ┌──────────────────┐       ┌───────────────────┐
│  Sonic / CC /  │ tools │  excalidraw-mcp  │ file  │   Any renderer    │
│  Antigravity / │──────►│                  │──────►│   that reads      │
│  Cursor / etc  │       │  scene state +   │ watch │   .excalidraw* :  │
│  (Axis 1:      │◄──────│  diff engine +   │◄──────│   Vite app /      │
│   consumers)   │       │  HTTP + WS + MCP │       │   VS Code ext /   │
└────────────────┘       └──────────────────┘       │   Obsidian /      │
                                                    │   future tools    │
                                                    │   (Axis 2:        │
                                                    │   canvases)       │
                                                    └───────────────────┘
```

### Server (`packages/server`)

- One always-on HTTP+WS service on `localhost:PORT`.
- In-memory canonical scene model. Mirrors to `.excalidraw` JSON file via
  `chokidar`-style watcher.
- **Diff engine.** Keeps `lastClaudeScene` snapshot. Any non-Claude write
  (renderer or external editor) becomes `userChanges` surfaced on the next
  `get_scene`. After Claude consumes `userChanges` once, it clears.
- **Mutation discipline.** `update_node` and `remove` refuse to touch IDs
  in `userChanges` unless caller passes `force: true`. This is the
  single most important UX detail in the project — it's what makes the
  brainstorm loop feel collaborative instead of stomp-y.

### MCP bridge (`packages/server` subcommand `mcp-stdio`)

- Spawns as a child process when an MCP client connects.
- Translates MCP frames to HTTP calls against the running server.
- Uses `@modelcontextprotocol/sdk` (TypeScript). For SDK questions consult
  the `claude-docs-skill` per the global `CLAUDE.md` rule — do not web
  search if that skill is installed.

### Renderer (`packages/renderer`)

- Vite + React, embeds `@excalidraw/excalidraw`.
- WS client subscribes to scene; calls `excalidrawAPI.updateScene` on push.
- `onChange` → debounced PUT to server.
- Renderer never writes the file. Only the server writes. Avoids
  two-writer races.
- Small badge tied to WS events shows when Claude is mid-write.

---

## Tool surface (v1)

| Tool | Returns | Notes |
|---|---|---|
| `get_scene` | `{elements, appState, files, userChanges}` | `userChanges` lists IDs touched by user since last Claude write |
| `add_node` | `{id}` | `{label, type, position?, color?, size?}`. Auto-position if omitted |
| `add_arrow` | `{id}` | `{from_id, to_id, label?, style?}`. Wraps the elbow-routing math from the existing Excalidraw skill |
| `update_node` | `{ok, skipped?}` | Refuses if id is in `userChanges` unless `force: true` |
| `remove` | `{ok, skipped?}` | Same protection rule as `update_node` |
| `apply_ops` | `{results[]}` | Batch any of the above in one round trip |

Deferred to v2 once the v1 loop works:

- `auto_layout(strategy)` — vertical / horizontal / hub / force
- `export_image(format)` — PNG/SVG via `@excalidraw/utils`
- Obsidian `.excalidraw.md` format adapter (Phase 5 work)
- Multiple concurrent scenes
- Resources/prompts (only tools are exposed; matches MCP Connector's surface)

---

## Phases

Each phase ends with a verification step. Don't move on until it passes.

### Phase 1 — Server skeleton

- [ ] Init monorepo, npm workspaces, TypeScript, prettier, eslint
- [ ] HTTP+WS server (Hono or Fastify); `/scene` GET/PUT, `/ws` for push
- [ ] In-memory scene model + `.excalidraw` JSON file mirror
- [ ] File watcher → reload scene on external change
- [ ] Diff engine: `lastClaudeScene` snapshot + `userChanges` computation
- [ ] **Verify:** `curl GET /scene` returns empty scene; `PUT /scene` persists
      to disk; touching the file externally surfaces `userChanges` on next GET

### Phase 2 — MCP stdio bridge

- [ ] `excalidraw-mcp mcp-stdio` subcommand using `@modelcontextprotocol/sdk`
- [ ] Six tools wired to HTTP calls against the running server
- [ ] Mutation discipline (refuse touched IDs without `force: true`)
- [ ] Register with Claude Code: `claude mcp add excalidraw -- npx excalidraw-mcp mcp-stdio`
- [ ] **Verify:** in Claude Code, *"add a rectangle labeled API"* produces
      one element in the file; `get_scene` returns it

### Phase 3 — Vite renderer

- [ ] Vite + React app, embed `<Excalidraw>` from `@excalidraw/excalidraw`
- [ ] WS client: subscribe to scene; `excalidrawAPI.updateScene` on push
- [ ] `onChange` → debounced PUT back to server
- [ ] "Claude is drawing" badge tied to WS events
- [ ] **Verify:** `npm run dev` opens at `localhost:PORT/render`; shows
      scene from server; edits round-trip to disk

### Phase 4 — Loop validation (the actual proof)

This phase is the project's reason to exist. If this loop doesn't feel right,
the architecture is wrong and should be reconsidered before going further.

- [ ] In Claude Code: *"draw a 3-tier web app"* → 3 boxes + 2 arrows appear
      in the renderer tab
- [ ] In renderer: drag the API box to a new position
- [ ] In Claude Code: *"add a Redis cache between API and DB"* → cache appears,
      API stays where you dragged it
- [ ] In Claude Code: *"what did I move?"* → Claude reports the API box's new
      position from `userChanges`

### Phase 5 — External editor canvas

The pluggable-canvas payoff.

- [ ] Open the same `.excalidraw` file in VS Code's Excalidraw extension
- [ ] **Verify:** edits in VS Code surface as `userChanges` next turn in
      Claude Code
- [ ] Add `.excalidraw.md` adapter handling Obsidian's frontmatter,
      `# Excalidraw Data` section, and optional JSON compression
- [ ] **Verify:** same loop works with the file inside an Obsidian vault,
      open in the Obsidian Excalidraw plugin

### Phase 6 — Document the contract

- [ ] README: install, Claude Code config snippet, three-line quickstart
- [ ] Decision doc: how `userChanges` semantics work, mutation discipline,
      what "single source of truth" means in practice
- [ ] **Sketch** (no code) of Sonic Phase 8.5 integration: HTTP MCP from
      Swift, where the MCP server runs (spawned by Sonic vs always-on),
      how the file path is configured. Feeds straight into Sonic's roadmap

---

## Tradeoffs accepted

These are deliberate. Don't "fix" them without explicit re-decision.

- **Diff is by ID, not by content.** Renaming or restructuring loses
  element identity in `userChanges`. The brainstorm UX (drag, delete, add)
  is well-served; large user-led restructures aren't. Acceptable for v1.
- **`userChanges` clears after Claude reads it once.** Simpler than
  multi-turn accumulation. If "remember the user's edit forever" becomes a
  need, we'd add a `userPinned` concept — defer until asked for.
- **Renderer never writes the file directly.** Only the server writes.
  This costs one extra hop on every renderer edit but eliminates a whole
  class of two-writer race bugs.
- **Single port, single process, no Docker, no sidecars.**
  `npx excalidraw-mcp` and you're running. If multi-tenancy or hosted
  deployment ever becomes a goal, this is the first thing to revisit.
- **No element naming layer.** Claude tracks Excalidraw's native UUIDs.
  This is fine for short conversations; if a turn goes stale and Claude
  loses track of an ID, it should re-find by label via `get_scene`.

---

## Explicit non-goals

To prevent scope creep:

- Real-time multi-user collaboration. One user, one canvas.
- Cloud hosting. The server is local.
- A custom canvas implementation. Excalidraw is the canvas; we are not
  rewriting it.
- A custom editor on top of `<Excalidraw>`. No toolbars, no panels, no
  opinions about what the human's editing UX should be.
- Authentication or access control. Local-only means trust boundary is
  the user's machine.
- Persistence beyond the `.excalidraw` file. No database, no event log,
  no version history. Git the file if you want history.
- Driving anything other than Excalidraw. No Mermaid, no draw.io, no
  generic diagram protocol.

---

## References

- **Existing Excalidraw skill** (uploaded by Jesper): port the arrow-routing
  math, color palettes, layout patterns, and validation rules directly into
  the server's `add_arrow` and auto-position logic. Don't rewrite — port.
- **`claude-docs-skill`**: use for any Claude Code, MCP TS SDK, or hooks
  questions per the global `CLAUDE.md` rule. Do not web search if this skill
  is installed.
- **`@excalidraw/excalidraw`** — the React component the renderer embeds.
  Key surface: the `excalidrawAPI` ref (`updateScene`, `getSceneElements`,
  `getAppState`) and the `onChange` prop.
- **`@excalidraw/utils`** — used in Phase 5+ for export.
- **Anthropic MCP Connector docs** (background only — we are NOT using this
  path): https://platform.claude.com/docs/en/agents-and-tools/mcp-connector
- **Obsidian Excalidraw plugin file format** (Phase 5 reference):
  https://deepwiki.com/zsviczian/obsidian-excalidraw-plugin/3.1-file-formats-and-storage

---

## Workflow

Per global `CLAUDE.md`:

- **Branch:** start on a feature branch from day one. Do not commit to `main`.
- **Commits:** incremental, descriptive, after each logical change.
- **Plan first:** the phase checklist in this file is the plan. Mark items
  as you go; summarize changes at each step.
- **Surgical changes:** every line touched should trace to a phase item.
- **Doc skills:** when a doc skill is installed, use it. Do not fall back
  to web search.

---

## Definition of done (for this project, not any phase)

The project is done when Phase 4's validation loop runs end-to-end with
two MCP clients (Claude Code and one other — Antigravity, Cursor, or a
direct API test harness) talking to the same server, and Phase 5's
external-editor loop works with at least one of {VS Code Excalidraw
extension, Obsidian Excalidraw plugin}.

Anything beyond that — Sonic integration, hosted deployment, additional
tools — is a follow-up project that builds on this one.