import { createServerFn } from '@tanstack/react-start';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { z } from 'zod';

const untyped = (db: unknown) => db as SupabaseClient;
const owner = async (db: SupabaseClient) => { const r = await db.rpc('is_workspace_owner'); if (r.data !== true) throw new Error('Only the workspace owner can do this.'); };

/* ---------- Settings & alerts ---------- */
const settingsSchema = z.object({ offer: z.string().max(3000), alert_email: z.string().trim().max(200), telegram_token: z.string().trim().max(200), telegram_chat_id: z.string().trim().max(100), booking_link: z.string().trim().max(500) });

export const getSettings = createServerFn({ method: 'GET' }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const { settingsFor } = await import('./growth.server');
  const db = untyped(context.supabase);
  const [settings, suppressions, templates] = await Promise.all([
    settingsFor(db, context.userId),
    db.from('suppressions').select('id,value,reason,created_at').order('created_at', { ascending: false }).limit(500),
    db.from('templates').select('*').order('created_at', { ascending: false }).limit(200),
  ]);
  return { settings, suppressions: (suppressions.data ?? []) as { id: string; value: string; reason: string; created_at: string }[], templates: (templates.data ?? []) as { id: string; name: string; subject: string; body: string }[] };
});

export const saveSettings = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => settingsSchema.parse(d)).handler(async ({ data, context }) => {
  const db = untyped(context.supabase); await owner(db);
  const { error } = await db.from('app_settings').upsert({ user_id: context.userId, ...data, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
  return { ok: true };
});

export const testAlert = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  await owner(untyped(context.supabase));
  const { sendAlert } = await import('./growth.server');
  const sent = await sendAlert(context.userId, '🔔 Test alert from Outreacher Pro', 'Alerts are working. You will get one like this when a lead replies with interest or a question.');
  if (!sent.length) throw new Error('Add an alert email or Telegram details first, then save.');
  return { sent };
});

/* ---------- AI ---------- */
export const writeFirstLines = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ list_id: z.string().uuid() }).parse(d)).handler(async ({ data, context }) => {
  const db = untyped(context.supabase); await owner(db);
  // Each account has a daily AI allowance so the shared AI budget lasts for everyone.
  const granted = Number((await db.rpc('take_ai_quota', { p_units: 6 })).data ?? 0);
  if (granted <= 0) throw new Error('Daily AI limit reached for your account (500 AI first lines per day). It resets tomorrow.');
  const { generateFirstLines } = await import('./growth.server');
  return generateFirstLines(db, context.userId, data.list_id, granted);
});

export const aiDraftReply = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ id: z.string().uuid() }).parse(d)).handler(async ({ data, context }) => {
  const db = untyped(context.supabase); await owner(db);
  const [{ loadThread }, { draftReply }, { settingsFor }] = await Promise.all([import('./outreach.server'), import('./ai.server'), import('./growth.server')]);
  const thread = await loadThread(context.supabase, data.id);
  const s = await settingsFor(db, context.userId);
  return { draft: await draftReply(thread.items, s.offer, s.booking_link) };
});

export const aiWriteSequence = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ offer: z.string().trim().min(5).max(2000), audience: z.string().trim().max(500), tone: z.string().trim().max(100), steps: z.coerce.number().int().min(1).max(6) }).parse(d)).handler(async ({ data, context }) => {
  await owner(untyped(context.supabase));
  const { writeSequence } = await import('./ai.server');
  return { steps: await writeSequence(data) };
});

export const aiImproveEmail = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ subject: z.string().max(500), body: z.string().min(1).max(20000) }).parse(d)).handler(async ({ data, context }) => {
  await owner(untyped(context.supabase));
  const { improveEmail } = await import('./ai.server');
  return improveEmail(data.subject, data.body);
});

/* ---------- Insights & pipeline ---------- */
export const getInsights = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ id: z.string().uuid() }).parse(d)).handler(async ({ data, context }) => {
  const { data: insights, error } = await untyped(context.supabase).rpc('campaign_insights', { p_campaign: data.id });
  if (error) throw new Error(error.message);
  return insights as { steps: { step: number; variant: number; sent: number; replied: number }[]; inboxes: { email: string; sent: number; replied: number; bounced: number }[]; categories: Record<string, number> };
});

export const STAGES = ['new', 'replied', 'interested', 'call booked', 'proposal sent', 'won', 'lost'] as const;
export const getPipeline = createServerFn({ method: 'GET' }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const { data, error } = await untyped(context.supabase).from('contacts').select('id,email,first_name,last_name,company,website,stage,deal_value,notes,status').neq('stage', 'new').order('created_at', { ascending: false }).limit(1000);
  if (error) throw new Error(error.message);
  return (data ?? []) as { id: string; email: string; first_name: string; last_name: string; company: string; website: string; stage: string; deal_value: number; notes: string; status: string }[];
});

export const updateLead = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ id: z.string().uuid(), stage: z.enum(STAGES).optional(), deal_value: z.coerce.number().min(0).max(1e9).optional(), notes: z.string().max(5000).optional() }).parse(d)).handler(async ({ data, context }) => {
  const { id, ...patch } = data;
  const { error } = await untyped(context.supabase).from('contacts').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
  return { ok: true };
});

/* ---------- Do-not-contact & templates ---------- */
export const addSuppressions = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ values: z.array(z.string().max(320)).min(1).max(5000), reason: z.string().max(200).default('added manually') }).parse(d)).handler(async ({ data, context }) => {
  const db = untyped(context.supabase); await owner(db);
  const { suppress } = await import('./growth.server');
  return suppress(db, context.userId, data.values, data.reason);
});

export const removeSuppression = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ id: z.string().uuid() }).parse(d)).handler(async ({ data, context }) => {
  const { error } = await untyped(context.supabase).from('suppressions').delete().eq('id', data.id);
  if (error) throw new Error(error.message);
  return { ok: true };
});

export const saveTemplate = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ id: z.string().uuid().optional(), name: z.string().trim().min(1).max(120), subject: z.string().max(500).default(''), body: z.string().min(1).max(20000) }).parse(d)).handler(async ({ data, context }) => {
  const db = untyped(context.supabase); await owner(db);
  const { id, ...fields } = data;
  const { error } = id ? await db.from('templates').update(fields).eq('id', id) : await db.from('templates').insert({ ...fields, user_id: context.userId });
  if (error) throw new Error(error.message);
  return { ok: true };
});

export const deleteTemplate = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ id: z.string().uuid() }).parse(d)).handler(async ({ data, context }) => {
  const { error } = await untyped(context.supabase).from('templates').delete().eq('id', data.id);
  if (error) throw new Error(error.message);
  return { ok: true };
});
