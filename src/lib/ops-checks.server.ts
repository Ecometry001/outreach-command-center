// Read-only health checks for the owner's ops endpoint. They never send email and never change any data.
import type { SupabaseClient } from '@supabase/supabase-js';
import { SEND_LIMITS, dayCap, judge } from './send-guard';

type InboxRow = { id: string; email: string; daily_limit: number; active: boolean; status: string };

/** For every inbox: what it sent in the last hour and 24 hours (all campaigns, first emails and follow-ups) and what the send cap would say. */
export async function guardProbe(db: SupabaseClient) {
  const { data, error } = await db.from('inboxes').select('id,email,daily_limit,active,status');
  if (error) return { error: error.message };
  const since = (ms: number) => new Date(Date.now() - ms).toISOString();
  const inboxes = await Promise.all(((data ?? []) as InboxRow[]).map(async i => {
    const [hour, day] = await Promise.all([
      db.from('sent_emails').select('id', { count: 'exact', head: true }).eq('inbox_id', i.id).gte('sent_at', since(3600_000)),
      db.from('sent_emails').select('id', { count: 'exact', head: true }).eq('inbox_id', i.id).gte('sent_at', since(86400_000)),
    ]);
    const failed = hour.error ?? day.error;
    if (failed) return { email: i.email, error: failed.message };
    const counts = { lastHour: hour.count ?? 0, last24h: day.count ?? 0 };
    const verdict = judge(counts, i.daily_limit);
    return { email: i.email, active: i.active, status: i.status, ...counts, cap: dayCap(i.daily_limit), verdict: verdict.ok ? 'ok' : verdict.reason };
  }));
  return { limits: SEND_LIMITS, inboxes };
}

/** Asks the AI one tiny question, to see whether the note writer and reply sorter can work right now. */
export async function aiProbe() {
  const { ask } = await import('./ai.server');
  try {
    const reply = await ask([{ role: 'user', content: 'Reply with the single word OK.' }], 0, true);
    return { ok: true, reply: reply.slice(0, 40) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
