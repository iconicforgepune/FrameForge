import 'dotenv/config';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createFrameForgeMcpServer } from './server/mcp.ts';

async function main() {
  const server = createFrameForgeMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('FrameForge Studio MCP server running on stdio');
}

main().catch((err) => {
  console.error('Fatal MCP stdio error:', err);
  process.exit(1);
});
