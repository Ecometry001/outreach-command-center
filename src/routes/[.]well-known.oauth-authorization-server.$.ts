import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/.well-known/oauth-authorization-server/$')({
  server: {
    handlers: {
      GET: async ({ request }) => (await import('@/lib/ai-auth.server')).serverMetadata(request),
      OPTIONS: async () => (await import('@/lib/ai-auth.server')).preflight(),
    },
  },
});
