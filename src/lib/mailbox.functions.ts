import { createServerFn } from '@tanstack/react-start';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { z } from 'zod';

const untyped = (db: unknown) => db as SupabaseClient;
const owner = async (db: SupabaseClient) => { const r = await db.rpc('is_workspace_owner'); if (r.data !== true) throw new Error('Only the workspace owner can do this.'); };

export type MailThread = { thread_key: string; inbox_id: string; subject: string; counterpart: string; counterpart_name: string; snippet: string; last_at: string; messages: number; unread: number; has_reply?: boolean; has_bounce?: boolean; has_auto?: boolean; bounced_email?: string | null };
export const MAIL_KINDS = ['all', 'replies', 'waiting', 'bounces', 'delays', 'auto'] as const;
export type MailKind = (typeof MAIL_KINDS)[number];
export type MailSync = { inbox_id: string; folder: 'inbox' | 'sent'; stored: number; total: number | null; done: boolean; error: string | null; synced_at: string | null };

export const getMailbox = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth])
  .inputValidator(d => z.object({ inbox_id: z.string().uuid().nullable(), search: z.string().trim().max(200), unread: z.boolean(), offset: z.number().int().min(0).max(100000), kind: z.enum(MAIL_KINDS).default('all') }).parse(d))
  .handler(async ({ data, context }) => {
    const db = untyped(context.supabase);
    const [threads, sync, settings, counts] = await Promise.all([
      db.rpc('mailbox_threads', { p_inbox: data.inbox_id, p_search: data.search || null, p_unread: data.unread, p_limit: 50, p_offset: data.offset, p_kind: data.kind }),
      db.from('mailbox_sync').select('inbox_id,folder,stored,total,done,error,synced_at'),
      db.from('app_settings').select('history_limit,auto_clean_bounces').eq('user_id', context.userId).maybeSingle(),
      (async () => { const { supabaseAdmin } = await import('@/integrations/supabase/client.server'); const { cached, mailKindCounts } = await import('./stats-cache.server'); const admin = untyped(supabaseAdmin); return cached(admin, context.userId, 'mail_kinds', () => mailKindCounts(admin, context.userId)).catch(() => ({})); })(),
    ]);
    if (threads.error) throw new Error(threads.error.message);
    return {
      threads: (threads.data ?? []) as MailThread[],
      sync: (sync.data ?? []) as MailSync[],
      historyLimit: (settings.data as { history_limit?: number } | null)?.history_limit ?? 1000,
      autoClean: (settings.data as { auto_clean_bounces?: boolean } | null)?.auto_clean_bounces ?? true,
      counts: (counts ?? {}) as Partial<Record<'replies' | 'bounces' | 'delays' | 'auto', number>>,
    };
  });

export type ReplyItem = MailThread & { last_in: string; last_out: string | null; replied: boolean; ai_status: string | null };
const ROBOT = /(no-?reply|do-?not-?reply|mailer-daemon|postmaster|notifications?@|@accounts\.google\.com|@google\.com$|@shopify\.com$|@shop\.tiktok\.com$)/i;

/** Every real conversation where the other person wrote back, split into "needs your reply" and "already replied", newest first. */
export const getReplyBoard = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const db = untyped(context.supabase);
  const [threads, leads] = await Promise.all([
    db.from('mailbox_thread_index').select('inbox_id,thread_key,subject,counterpart,counterpart_name,snippet,last_at,last_in_at,messages,unread,has_reply,has_bounce,has_auto,bounced_email').eq('has_reply', true).eq('has_sent', true).not('last_in_at', 'is', null).order('last_in_at', { ascending: false }).limit(1500),
    db.from('mailbox_leads').select('inbox_id,thread_key,ai_status,last_inbound_at,last_outbound_at').limit(5000),
  ]);
  if (threads.error) throw new Error(threads.error.message);
  type T = MailThread & { last_in_at: string };
  type L = { inbox_id: string; thread_key: string; ai_status: string | null; last_inbound_at: string | null; last_outbound_at: string | null };
  const leadBy = new Map(((leads.data ?? []) as L[]).map(l => [l.inbox_id + '|' + l.thread_key, l]));
  const t = (v?: string | null) => (v ? new Date(v).getTime() : 0);
  const items: ReplyItem[] = [];
  for (const row of (threads.data ?? []) as T[]) {
    const lead = leadBy.get(row.inbox_id + '|' + row.thread_key);
    if (ROBOT.test(row.counterpart ?? '') || lead?.ai_status === 'ignore') continue;
    const lastIn = Math.max(t(row.last_in_at), t(lead?.last_inbound_at));
    const outFromThread = t(row.last_at) > t(row.last_in_at) + 1000 ? t(row.last_at) : 0;
    const lastOut = Math.max(outFromThread, t(lead?.last_outbound_at));
    items.push({ ...row, last_in: new Date(lastIn).toISOString(), last_out: lastOut ? new Date(lastOut).toISOString() : null, replied: lastOut > lastIn, ai_status: lead?.ai_status ?? null });
  }
  items.sort((a, b) => t(b.last_in) - t(a.last_in));
  return { items };
});

export const getConversation = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth])
  .inputValidator(d => z.object({ inbox_id: z.string().uuid(), thread_key: z.string().min(1).max(500) }).parse(d))
  .handler(async ({ data, context }) => {
    const { loadConversation } = await import('./mailbox.server');
    return loadConversation(untyped(context.supabase), data.inbox_id, data.thread_key);
  });

export const replyConversation = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth])
  .inputValidator(d => z.object({ inbox_id: z.string().uuid(), thread_key: z.string().min(1).max(500), body: z.string().trim().min(1).max(20000) }).parse(d))
  .handler(async ({ data, context }) => {
    const db = untyped(context.supabase); await owner(db);
    const { replyInConversation } = await import('./mailbox.server');
    return replyInConversation(db, context.userId, data.inbox_id, data.thread_key, data.body);
  });

export const syncMailboxNow = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  await owner(untyped(context.supabase));
  const { syncHistory } = await import('./mailbox.server');
  // 10 workers side by side: each claims the next inbox that isn't being synced, so all inboxes are covered quickly.
  const logs = await Promise.all(Array.from({ length: 10 }, (_, i) => new Promise<string[]>(r => setTimeout(r, i * 150)).then(() => syncHistory(22000, context.userId).catch(() => [] as string[]))));
  return { log: [...new Set(logs.flat().filter(l => !l.endsWith('already syncing')))] };
});

/** Moves bounce notices to Trash in every inbox (the dead addresses are already on the do-not-contact list). Call again while `remaining` > 0. */
export const cleanBouncesNow = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  await owner(untyped(context.supabase));
  const { cleanBounces } = await import('./mailbox.server');
  return cleanBounces(22000, context.userId);
});

export const setAutoClean = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth])
  .inputValidator(d => z.object({ on: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    const db = untyped(context.supabase); await owner(db);
    const { error } = await db.from('app_settings').upsert({ user_id: context.userId, auto_clean_bounces: data.on, updated_at: new Date().toISOString() });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const setHistoryLimit = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth])
  .inputValidator(d => z.object({ limit: z.number().int().min(100).max(10000) }).parse(d))
  .handler(async ({ data, context }) => {
    const db = untyped(context.supabase); await owner(db);
    const { error } = await db.from('app_settings').upsert({ user_id: context.userId, history_limit: data.limit, updated_at: new Date().toISOString() });
    if (error) throw new Error(error.message);
    // Folders already marked complete continue fetching older mail up to the new limit.
    const { reopenHistory } = await import('./mailbox.server');
    await reopenHistory(context.userId, data.limit);
    return { ok: true };
  });
