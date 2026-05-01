import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

// MCP stdio bridge. Talks HTTP to a running excalidraw-mcp server (the
// "single always-on" server from the plan). If no server is reachable at
// the configured port, the CLI auto-starts one in-process before this
// module runs — keeping the architecture decision intact while making the
// bridge usable as a one-liner from `claude mcp add`.

export type BridgeConfig = {
  baseUrl: string;
};

export async function startMcpBridge(config: BridgeConfig): Promise<void> {
  const server = new McpServer({
    name: 'excalidraw-mcp',
    version: '0.0.1',
  });

  const post = async (path: string, body: unknown): Promise<unknown> => {
    const res = await fetch(`${config.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${path} ${res.status}: ${await res.text()}`);
    return res.json();
  };

  const get = async (path: string): Promise<unknown> => {
    const res = await fetch(`${config.baseUrl}${path}`);
    if (!res.ok) throw new Error(`${path} ${res.status}: ${await res.text()}`);
    return res.json();
  };

  const json = (data: unknown) => ({
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
    structuredContent: data as Record<string, unknown>,
  });

  server.registerTool(
    'get_scene',
    {
      description:
        'Return the current Excalidraw scene plus userChanges (IDs the user has modified since the last Claude write). Reading clears userChanges.',
      inputSchema: {},
    },
    async () => json(await get('/scene')),
  );

  server.registerTool(
    'add_node',
    {
      description:
        'Add a labeled shape (rectangle/ellipse/diamond) to the scene. Auto-positions if no position is given. Returns the new element id.',
      inputSchema: {
        label: z.string().optional(),
        type: z.enum(['rectangle', 'ellipse', 'diamond']).optional(),
        role: z
          .string()
          .describe(
            'Color role: frontend|backend|api|database|cache|queue|storage|user|orchestration|external|monitoring|ai|...',
          )
          .optional(),
        position: z.object({ x: z.number(), y: z.number() }).optional(),
        size: z.object({ width: z.number(), height: z.number() }).optional(),
        backgroundColor: z.string().optional(),
        strokeColor: z.string().optional(),
      },
    },
    async (args) => json(await post('/tools/add_node', args)),
  );

  server.registerTool(
    'add_arrow',
    {
      description:
        'Add an elbow-routed arrow between two existing shapes. Edges and routing are computed automatically.',
      inputSchema: {
        from_id: z.string(),
        to_id: z.string(),
        label: z.string().optional(),
        strokeColor: z.string().optional(),
      },
    },
    async (args) => json(await post('/tools/add_arrow', args)),
  );

  server.registerTool(
    'update_node',
    {
      description:
        'Mutate an existing element. Refuses to touch IDs in userChanges unless force:true (mutation discipline).',
      inputSchema: {
        id: z.string(),
        label: z.string().optional(),
        position: z.object({ x: z.number(), y: z.number() }).optional(),
        size: z.object({ width: z.number(), height: z.number() }).optional(),
        backgroundColor: z.string().optional(),
        strokeColor: z.string().optional(),
        force: z.boolean().optional(),
      },
    },
    async (args) => json(await post('/tools/update_node', args)),
  );

  server.registerTool(
    'remove',
    {
      description:
        'Soft-delete an element (and its bound text + incident arrows). Refuses to touch protected IDs unless force:true.',
      inputSchema: {
        id: z.string(),
        force: z.boolean().optional(),
      },
    },
    async (args) => json(await post('/tools/remove', args)),
  );

  server.registerTool(
    'apply_ops',
    {
      description: 'Apply a batch of {add_node|add_arrow|update_node|remove} ops in one round trip.',
      inputSchema: {
        ops: z.array(
          z.union([
            z.object({ tool: z.literal('add_node'), input: z.record(z.string(), z.unknown()) }),
            z.object({ tool: z.literal('add_arrow'), input: z.record(z.string(), z.unknown()) }),
            z.object({ tool: z.literal('update_node'), input: z.record(z.string(), z.unknown()) }),
            z.object({ tool: z.literal('remove'), input: z.record(z.string(), z.unknown()) }),
          ]),
        ),
      },
    },
    async (args) => json(await post('/tools/apply_ops', args)),
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
}
