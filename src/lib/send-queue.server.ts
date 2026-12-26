// Server-only: sends follow-up drafts the owner approved for sending ("send_now"), a few at a time, spaced out.
// Runs from the engine (?task=send-drafts, and after each follow-up scan) until the queue is empty.
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '@/integrations/supabase/client.server';
import { replyInConversation } from './mailbox.server';
import { markSent } from './followups.server';

const admin = supabaseAdmin as unknown as SupabaseClient;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
// Gmail's own sending cap (5.4.5) is temporary: buyer replies wait and retry instead of being dropped.
const LIMIT_RE = /5\.4\.5|sending limit|limit exceeded|rate limit|too many/i;
const restUntil = new Map<string, number>(); // inbox -> retry after

export async function sendQueuedDrafts(budgetMs = 35000) {
  const end = Date.now() + budgetMs;
  const log: string[] = [];
  const { data } = await admin.from('mailbox_leads').select('inbox_id,thread_key,user_id,counterpart,draft_body,followups_sent')
    .eq('send_now', true).eq('paused', false).not('draft_body', 'is', null).order('last_inbound_at', { ascending: false }).limit(25);
  for (const lead of (data ?? []) as { inbox_id: string; thread_key: string; user_id: string; counterpart: string; draft_body: string; followups_sent: number }[]) {
    if (Date.now() > end - 6000) break;
    if ((restUntil.get(lead.inbox_id) ?? 0) > Date.now()) continue; // this inbox hit Gmail's cap: try again later
    // Claim it first so two runs never send the same reply twice.
    const { data: claimed } = await admin.from('mailbox_leads').update({ send_now: false }).eq('inbox_id', lead.inbox_id).eq('thread_key', lead.thread_key).eq('send_now', true).select('inbox_id');
    if (!claimed?.length) continue;
    try {
      await replyInConversation(admin, lead.user_id, lead.inbox_id, lead.thread_key, lead.draft_body);
      await markSent(lead.inbox_id, lead.thread_key, lead.followups_sent ?? 0);
      log.push(`sent → ${lead.counterpart}`);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (LIMIT_RE.test(message)) {
        // Not a real failure: keep the reply queued and retry in 20 minutes.
        restUntil.set(lead.inbox_id, Date.now() + 20 * 60000);
        await admin.from('mailbox_leads').update({ send_now: true, error: 'Waiting: Gmail sending limit reached, will retry automatically.' }).eq('inbox_id', lead.inbox_id).eq('thread_key', lead.thread_key);
        log.push(`waiting (Gmail limit) → ${lead.counterpart}`);
        continue;
      }
      await admin.from('mailbox_leads').update({ error: `Not sent: ${message}`.slice(0, 300) }).eq('inbox_id', lead.inbox_id).eq('thread_key', lead.thread_key);
      log.push(`failed → ${lead.counterpart}: ${message.slice(0, 120)}`);
    }
    await sleep(1500); // spaced out, like a person replying
  }
  return log;
}
