import { createFileRoute } from '@tanstack/react-router';

// Called every few minutes by a database cron job (pg_cron + pg_net).
// Sends due campaign emails and checks every inbox for new replies.
export const Route = createFileRoute('/api/engine')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const token = /^Bearer\s+(\S+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
        if (!token) return new Response('Unauthorized', { status: 401 });
        const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
        const { data: ok } = await (supabaseAdmin.rpc as unknown as (fn: string, args: object) => Promise<{ data: boolean | null }>)('verify_engine_token', { p_token: token });
        if (ok !== true) return new Response('Unauthorized', { status: 401 });
        const { runScheduler, checkReplies } = await import('@/lib/outreach.server');
        const sent = await runScheduler(20000).catch((e: unknown) => [`scheduler error: ${e instanceof Error ? e.message : e}`]);
        const replies = await checkReplies(20000).catch((e: unknown) => [`reply check error: ${e instanceof Error ? e.message : e}`]);
        return Response.json({ sent, replies });
      },
    },
  },
});
