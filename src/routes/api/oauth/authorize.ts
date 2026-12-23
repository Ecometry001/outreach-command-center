import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/api/oauth/authorize')({
  server: {
    handlers: {
      GET: async ({ request }) => (await import('@/lib/ai-auth.server')).startAuthorize(request),
      OPTIONS: async () => (await import('@/lib/ai-auth.server')).preflight(),
    },
  },
});
