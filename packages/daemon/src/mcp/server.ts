import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { MCP_INSTRUCTIONS, MCP_SERVER_NAME } from './instructions.js';
import { registerTools, type ToolDeps } from './tools.js';

export function createMcpServer(deps: ToolDeps): McpServer {
  const server = new McpServer(
    { name: MCP_SERVER_NAME, version: deps.ctx.version },
    { capabilities: { tools: {} }, instructions: MCP_INSTRUCTIONS },
  );
  registerTools(server, deps);
  return server;
}
