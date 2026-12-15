import { createServerFn } from '@tanstack/react-start';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { z } from 'zod';

const untyped = (db: unknown) => db as SupabaseClient;
const owner = async (db: SupabaseClient) => { const r = await db.rpc('is_workspace_owner'); if (r.data !== true) throw new Error('Only the workspace owner can do this.'); };
const key = { inbox_id: z.string().uuid(), thread_key: z.string().min(1).max(500) };

export type FollowupLead = {
  inbox_id: string; thread_key: string; counterpart: string; counterpart_name: string; subject: string; ai_status: string; ai_summary: string;
  last_inbound_at: string | null; last_outbound_at: string | null; last_from: 'me' | 'them' | null; followups_sent: number; last_followup_at: string | null;
  draft_body: string | null; draft_at: string | null; paused: boolean; error: string | null;
};
export type FollowupSettings = { followup_enabled: boolean; followup_mode: 'review' | 'auto'; followup_wait_days: number; followup_max: number; followup_lookback_days: number };
const settingsSchema = z.object({ followup_enabled: z.boolean(), followup_mode: z.enum(['review', 'auto']), followup_wait_days: z.number().int().min(1).max(30), followup_max: z.number().int().min(1).max(6), followup_lookback_days: z.number().int().min(7).max(365) });

export const getFollowups = createServerFn({ method: 'GET' }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const db = untyped(context.supabase);
  const [leads, settings, progress] = await Promise.all([
    db.from('mailbox_leads').select('inbox_id,thread_key,counterpart,counterpart_name,subject,ai_status,ai_summary,last_inbound_at,last_outbound_at,last_from,followups_sent,last_followup_at,draft_body,draft_at,paused,error').in('ai_status', ['interested', 'question']).order('last_inbound_at', { ascending: false }).limit(500),
    db.from('app_settings').select('followup_enabled,followup_mode,followup_wait_days,followup_max,followup_lookback_days').eq('user_id', context.userId).maybeSingle(),
    db.rpc('mailbox_lead_progress'),
  ]);
  if (leads.error) throw new Error(leads.error.message);
  const p = ((progress.data ?? []) as { checked: number; total: number }[])[0];
  return {
    leads: (leads.data ?? []) as FollowupLead[],
    settings: { followup_enabled: true, followup_mode: 'review', followup_wait_days: 3, followup_max: 3, followup_lookback_days: 90, ...(settings.data ?? {}) } as FollowupSettings,
    progress: { checked: Number(p?.checked ?? 0), total: Number(p?.total ?? 0) },
  };
});

export const saveFollowupSettings = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => settingsSchema.parse(d)).handler(async ({ data, context }) => {
  const db = untyped(context.supabase); await owner(db);
  const { error } = await db.from('app_settings').upsert({ user_id: context.userId, ...data, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
  return { ok: true };
});

export const sendFollowup = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth])
  .inputValidator(d => z.object({ ...key, body: z.string().trim().min(1).max(20000) }).parse(d))
  .handler(async ({ data, context }) => {
    const db = untyped(context.supabase); await owner(db);
    const { data: lead } = await db.from('mailbox_leads').select('followups_sent').eq('inbox_id', data.inbox_id).eq('thread_key', data.thread_key).single();
    if (!lead) throw new Error('This buyer is no longer in your follow-ups.');
    const [{ replyInConversation }, { markSent }] = await Promise.all([import('./mailbox.server'), import('./followups.server')]);
    await replyInConversation(db, context.userId, data.inbox_id, data.thread_key, data.body);
    await markSent(data.inbox_id, data.thread_key, (lead as { followups_sent: number }).followups_sent);
    return { ok: true };
  });

export const updateLead = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth])
  .inputValidator(d => z.object({ ...key, action: z.enum(['stop', 'resume', 'discard_draft', 'not_buyer']) }).parse(d))
  .handler(async ({ data, context }) => {
    const db = untyped(context.supabase); await owner(db);
    const patch = data.action === 'stop' ? { paused: true, draft_body: null, draft_at: null }
      : data.action === 'resume' ? { paused: false }
      : data.action === 'not_buyer' ? { ai_status: 'not_interested', draft_body: null, draft_at: null }
      // Skip this draft: wait the usual number of days before writing a new one.
      : { draft_body: null, draft_at: null, last_outbound_at: new Date().toISOString() };
    const { error } = await db.from('mailbox_leads').update(patch).eq('inbox_id', data.inbox_id).eq('thread_key', data.thread_key);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const scanLeadsNow = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  await owner(untyped(context.supabase));
  const { runLeadFollowups } = await import('./followups.server');
  return { log: await runLeadFollowups(25000, context.userId) };
});
