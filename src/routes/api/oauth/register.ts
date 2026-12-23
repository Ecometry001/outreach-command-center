import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/api/oauth/register')({
  server: {
    handlers: {
      POST: async ({ request }) => (await import('@/lib/ai-auth.server')).registerClient(request),
      OPTIONS: async () => (await import('@/lib/ai-auth.server')).preflight(),
    },
  },
});
