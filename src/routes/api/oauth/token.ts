import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/api/oauth/token')({
  server: {
    handlers: {
      POST: async ({ request }) => (await import('@/lib/ai-auth.server')).exchangeToken(request),
      OPTIONS: async () => (await import('@/lib/ai-auth.server')).preflight(),
    },
  },
});
