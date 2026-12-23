import { createFileRoute } from '@tanstack/react-router';

// Called by database cron jobs (pg_cron + pg_net): ?task=send every 15 seconds, ?task=replies every 2 minutes, ?task=warmup every 5 minutes, ?task=history every minute, ?task=leads every 5 minutes.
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
        const { runScheduler, checkReplies, runWarmup } = await import('@/lib/outreach.server');
        const task = new URL(request.url).searchParams.get('task') ?? 'all';
        if (task === 'history') {
          const { syncHistory } = await import('@/lib/mailbox.server');
          const history = await syncHistory(32000).catch((e: unknown) => [`mailbox sync error: ${e instanceof Error ? e.message : e}`]);
          const { cleanBounces } = await import('@/lib/mailbox.server');
          const cleaned = await cleanBounces(9000).then(r => r.log).catch((e: unknown) => [`bounce clean-up error: ${e instanceof Error ? e.message : e}`]);
          return Response.json({ history, cleaned });
        }
        if (task === 'retest') {
          const { retestInboxes } = await import('@/lib/mailbox.server');
          return Response.json({ retest: await retestInboxes().catch((e: unknown) => [`retest error: ${e instanceof Error ? e.message : e}`]) });
        }
        if (task === 'send-drafts') {
          const { sendQueuedDrafts } = await import('@/lib/send-queue.server');
          return Response.json({ drafts: await sendQueuedDrafts(40000).catch((e: unknown) => [`draft sending error: ${e instanceof Error ? e.message : e}`]) });
        }
        if (task === 'scan') {
          const { scanSites, scanAdmin } = await import('@/lib/site-scan.server');
          // "Find leads" searches whose page was closed carry on here; the scan then gets the rest of the time.
          const { advanceOpenSearches } = await import('@/lib/leads.server');
          const leads = await advanceOpenSearches(12000).catch(() => 0);
          return Response.json({ leads, scan: await scanSites(scanAdmin, { budgetMs: leads ? 20000 : 38000, batch: 12 }).catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) })) });
        }
        if (task === 'leads') {
          const { runLeadFollowups } = await import('@/lib/followups.server');
          return Response.json({ leads: await runLeadFollowups(28000).catch((e: unknown) => [`follow-up error: ${e instanceof Error ? e.message : e}`]) });
        }
        if (task === 'warmup') return Response.json({ warmup: await runWarmup(40000).catch((e: unknown) => [`warm-up error: ${e instanceof Error ? e.message : e}`]) });
        const sent = task === 'replies' ? [] : await runScheduler(task === 'send' ? 40000 : 20000).catch((e: unknown) => [`scheduler error: ${e instanceof Error ? e.message : e}`]);
        // Mailbox sync already reads every inbox each minute and feeds Replies, so the 'replies' task only sorts and checks health.
        const replies = task === 'send' || task === 'replies' ? [] : await checkReplies(20000).catch((e: unknown) => [`reply check error: ${e instanceof Error ? e.message : e}`]);
        if (task === 'send') return Response.json({ sent, replies });
        const { runAiTriage, runHealthCheck } = await import('@/lib/growth.server');
        const ai = await runAiTriage().catch((e: unknown) => [`AI triage error: ${e instanceof Error ? e.message : e}`]);
        const health = await runHealthCheck().catch((e: unknown) => [`health check error: ${e instanceof Error ? e.message : e}`]);
        return Response.json({ sent, replies, ai, health });
      },
    },
  },
});
