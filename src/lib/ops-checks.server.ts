// Read-only health checks for the owner's ops endpoint. They never send email and never change any data.
import type { SupabaseClient } from '@supabase/supabase-js';
import { SEND_LIMITS, dayCap, judge } from './send-guard';

// The site owner's account. Other accounts' inboxes are never touched by these checks.
const OWNER = '7b6d5e4e-3c90-48e1-815b-37225ec1ca4e';

type InboxRow = { id: string; email: string; daily_limit: number; active: boolean; status: string };

/** For every inbox: what it sent in the last hour and 24 hours (all campaigns, first emails and follow-ups) and what the send cap would say. */
export async function guardProbe(db: SupabaseClient) {
  const { data, error } = await db.from('inboxes').select('id,email,daily_limit,active,status').eq('user_id', OWNER);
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

/**
 * Signs in to each of the owner's inboxes the way the sender does (SMTP sign-in with no email sent, then IMAP) and
 * reports Google's exact answer. It changes nothing: the inbox status in the app is left as it is.
 */
export async function mailProbe(db: SupabaseClient, offset = 0, limit = 20) {
  const { testGmail, mailError } = await import('./mail.server');
  const { data, error } = await db.from('inboxes').select('*').eq('user_id', OWNER).order('email');
  if (error) return { error: error.message };
  const all = (data ?? []) as (InboxRow & Record<string, unknown>)[];
  const page = all.slice(offset, offset + limit);
  type Result = { email: string; active: boolean; app_status: string; ok: boolean; ms?: number; error?: string; raw?: string };
  const results: Result[] = new Array(page.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const n = next++;
      if (n >= page.length) return;
      const inbox = page[n]!;
      const base = { email: inbox.email, active: inbox.active, app_status: inbox.status };
      const { data: secret } = await db.from('inbox_secrets').select('app_password').eq('inbox_id', inbox.id).single();
      if (!secret) { results[n] = { ...base, ok: false, error: 'No app password is saved for this inbox.' }; continue; }
      const started = Date.now();
      try {
        await Promise.race([
          testGmail(inbox.email, secret.app_password, inbox as never),
          new Promise((_, reject) => setTimeout(() => reject(new Error('timed out after 25 seconds')), 25000)),
        ]);
        results[n] = { ...base, ok: true, ms: Date.now() - started };
      } catch (e) {
        results[n] = { ...base, ok: false, error: mailError(e), raw: (e instanceof Error ? e.message : String(e)).slice(0, 220) };
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return { total: all.length, offset, count: page.length, next: offset + limit < all.length ? offset + limit : null, results };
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
