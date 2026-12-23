import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/.well-known/oauth-protected-resource/$')({
  server: {
    handlers: {
      GET: async ({ request }) => (await import('@/lib/ai-auth.server')).resourceMetadata(request),
      OPTIONS: async () => (await import('@/lib/ai-auth.server')).preflight(),
    },
  },
});
