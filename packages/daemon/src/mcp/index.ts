import { randomUUID } from 'node:crypto';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import type { Hono } from 'hono';
import { ROUTES } from '@augdeck/shared';
import type { DaemonContext } from '../seams.js';
import { PanelStore } from './panels.js';
import { createMcpServer } from './server.js';

const MCP_SESSION_HEADER = 'mcp-session-id';

/**
 * C3 server on streamable HTTP. One transport per MCP session so concurrent claude sessions
 * cannot collide on JSON-RPC ids; augdeck session identity stays per request (x-augdeck-session).
 */
export function registerMcpRoutes(app: Hono, ctx: DaemonContext): PanelStore {
  const panels = new PanelStore(ctx);
  ctx.bus.snapshotProvider('panels', () => panels.list());

  const transports = new Map<string, WebStandardStreamableHTTPServerTransport>();

  app.all(ROUTES.mcp, async (c) => {
    const request = c.req.raw;

    let parsedBody: unknown;
    if (request.method === 'POST') {
      try {
        parsedBody = await request.json();
      } catch {
        return c.json(rpcError(-32700, 'Parse error: Invalid JSON'), 400);
      }
    }

    const sessionId = request.headers.get(MCP_SESSION_HEADER);
    if (sessionId !== null) {
      const known = transports.get(sessionId);
      if (!known) return c.json(rpcError(-32001, 'Session not found'), 404);
      return known.handleRequest(request, { parsedBody });
    }

    if (request.method !== 'POST' || !isInitializeRequest(parsedBody)) {
      return c.json(rpcError(-32000, 'Bad Request: No valid session ID provided'), 400);
    }

    const transport: WebStandardStreamableHTTPServerTransport =
      new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => {
          transports.set(id, transport);
          ctx.log.debug({ mcpSessionId: id }, 'mcp session initialized');
        },
        onsessionclosed: (id) => {
          transports.delete(id);
          ctx.log.debug({ mcpSessionId: id }, 'mcp session closed');
        },
      });
    transport.onclose = () => {
      if (transport.sessionId) transports.delete(transport.sessionId);
    };
    transport.onerror = (err) => ctx.log.warn({ err }, 'mcp transport error');

    await createMcpServer({ ctx, panels }).connect(transport);
    return transport.handleRequest(request, { parsedBody });
  });
  return panels;
}

function rpcError(code: number, message: string) {
  return { jsonrpc: '2.0' as const, error: { code, message }, id: null };
}
