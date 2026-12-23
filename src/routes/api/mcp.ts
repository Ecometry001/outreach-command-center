import { createFileRoute } from '@tanstack/react-router';

// The address people paste into Claude, ChatGPT or another AI. Speaks MCP (Model Context Protocol) over plain HTTP.
export const Route = createFileRoute('/api/mcp')({
  server: {
    handlers: {
      POST: async ({ request }) => (await import('@/lib/mcp.server')).handleMcp(request),
      GET: async ({ request }) => (await import('@/lib/mcp.server')).handleMcpGet(request),
      OPTIONS: async () => (await import('@/lib/ai-auth.server')).preflight(),
    },
  },
});
