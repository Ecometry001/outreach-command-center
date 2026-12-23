// Server-only: AI reply triage, instant alerts, AI first lines, settings.
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '@/integrations/supabase/client.server';
import { sendMail } from './mail.server';
import { classifyReply, readWebsite, writeFirstLine } from './ai.server';

const admin = supabaseAdmin as unknown as SupabaseClient;

export type Settings = { offer: string; alert_email: string; telegram_token: string; telegram_chat_id: string; booking_link: string; ai_api_key: string };
export const EMPTY_SETTINGS: Settings = { offer: '', alert_email: '', telegram_token: '', telegram_chat_id: '', booking_link: '', ai_api_key: '' };

export async function settingsFor(db: SupabaseClient, userId: string): Promise<Settings> {
  const { data } = await db.from('app_settings').select('*').eq('user_id', userId).maybeSingle();
  return { ...EMPTY_SETTINGS, ...(data ?? {}) } as Settings;
}

/* ---------- Instant alerts ---------- */

export async function sendAlert(userId: string, title: string, text: string) {
  const s = await settingsFor(admin, userId);
  const results: string[] = [];
  if (s.telegram_token && s.telegram_chat_id) {
    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(s.telegram_token)}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: s.telegram_chat_id, text: `${title}\n\n${text}`.slice(0, 3900) }),
    }).catch(() => null);
    results.push(res?.ok ? 'telegram' : 'telegram failed');
  }
  if (s.alert_email) {
    const { data: inbox } = await admin.from('inboxes').select('*').eq('user_id', userId).eq('status', 'connected').eq('active', true).limit(1).maybeSingle();
    const { data: secret } = inbox ? await admin.from('inbox_secrets').select('app_password').eq('inbox_id', inbox.id).single() : { data: null };
    if (inbox && secret) {
      await sendMail({ ...inbox, signature: '' }, secret.app_password, { to: s.alert_email, subject: title, body: text, messageId: `<${crypto.randomUUID()}@${String(inbox.email).split('@')[1]}>` })
        .then(() => results.push('email'), () => results.push('email failed'));
    }
  }
  return results;
}

/* ---------- AI reply triage ---------- */

const LABEL: Record<string, string | null> = { interested: 'interested', question: 'follow up later', not_interested: 'not interested', unsubscribe: 'not interested' };

/** Sorts new replies with AI, stops contacts who asked to unsubscribe, and alerts on hot leads. */
export async function runAiTriage(limit = 15, budgetMs = 15_000) {
  const log: string[] = [];
  const end = Date.now() + budgetMs; // the rest waits for the next run, so sending is never held up
  const { data: replies } = await admin.from('replies').select('id,user_id,inbox_id,contact_id,from_email,subject,body,label,received_at').is('ai_category', null).order('received_at', { ascending: false }).limit(limit); // newest first, so fresh replies are sorted within a minute
  for (const r of (replies ?? []) as { id: string; user_id: string; contact_id: string | null; from_email: string; subject: string; body: string; label: string | null; received_at: string }[]) {
    if (Date.now() > end) break;
    let result;
    try { result = await classifyReply(r.subject, r.body); } catch (e) { log.push(`AI triage paused: ${e instanceof Error ? e.message : e}`); break; }
    await admin.from('replies').update({ ai_category: result.category, ai_summary: result.summary, ...(r.label ? {} : { label: LABEL[result.category] ?? null }) }).eq('id', r.id);
    if (r.contact_id && result.category !== 'out_of_office') {
      const stage = result.category === 'interested' ? 'interested' : result.category === 'not_interested' || result.category === 'unsubscribe' ? 'lost' : 'replied';
      await admin.from('contacts').update({ stage }).eq('id', r.contact_id).in('stage', stage === 'replied' ? ['new'] : ['new', 'replied']);
    }
    if (result.category === 'unsubscribe') {
      await admin.from('contacts').update({ status: 'unsubscribed' }).eq('user_id', r.user_id).eq('email', r.from_email);
      await admin.from('suppressions').upsert({ user_id: r.user_id, value: r.from_email.toLowerCase(), reason: 'asked to unsubscribe' }, { onConflict: 'user_id,value' });
    }
    const fresh = Date.now() - new Date(r.received_at).getTime() < 2 * 86400000; // only alert for replies from the last 2 days
    if ((result.category === 'interested' || result.category === 'question') && fresh) {
      const sent = await sendAlert(r.user_id, `${result.category === 'interested' ? '🔥 Interested reply' : '❓ Question'} from ${r.from_email}`, `${result.summary}\n\n"${r.body.slice(0, 600)}"\n\nOpen Outreacher Pro → Replies to answer.`);
      log.push(`${r.from_email}: ${result.category} (alert: ${sent.join(', ') || 'no alert set up'})`);
    } else log.push(`${r.from_email}: ${result.category}`);
  }
  return log;
}

/* ---------- AI first lines ---------- */

/** Writes a personal first line for a few contacts in a list; call repeatedly until remaining is 0. */
export async function generateFirstLines(db: SupabaseClient, userId: string, listId: string, batch = 6) {
  const s = await settingsFor(db, userId);
  const { data } = await db.from('contacts').select('id,first_name,company,website,custom_fields').eq('list_id', listId).eq('status', 'active').is('custom_fields->>ai_line', null).limit(batch);
  const rows = (data ?? []) as { id: string; first_name: string; company: string; website: string; custom_fields: Record<string, string> }[];
  let written = 0;
  let failure = '';
  await Promise.all(rows.map(async c => {
    try {
      const site = c.website ? await readWebsite(c.website) : '';
      const line = await writeFirstLine(c, site, s.offer);
      if (!line) return;
      await db.from('contacts').update({ custom_fields: { ...(c.custom_fields ?? {}), ai_line: line } }).eq('id', c.id);
      written++;
    } catch (e) { failure = e instanceof Error ? e.message : 'AI failed'; }
  }));
  if (!written && failure) throw new Error(failure);
  const { count } = await db.from('contacts').select('id', { count: 'exact', head: true }).eq('list_id', listId).eq('status', 'active').is('custom_fields->>ai_line', null);
  return { written, remaining: count ?? 0 };
}

/* ---------- A/B testing ---------- */

type Version = { subject: string; body: string };
const winnerCache = new Map<string, { at: number; best: number | null }>();

/**
 * Picks which version of a step to send. Versions rotate evenly until each has 30+ sends,
 * then (if auto-winner is on) the best reply rate gets 90% of sends and the rest keep testing.
 */
export async function pickVariant(campaign: { id: string; ab_auto_winner?: boolean }, step: { position: number; subject: string; body: string; variants?: unknown }) {
  const versions: Version[] = [{ subject: step.subject, body: step.body }, ...((Array.isArray(step.variants) ? step.variants : []) as Version[]).filter(v => v && v.body)];
  if (versions.length === 1) return { index: 0, ...versions[0]! };
  const key = `${campaign.id}:${step.position}`;
  let cached = winnerCache.get(key);
  if (!cached || Date.now() - cached.at > 5 * 60_000) {
    let best: number | null = null;
    if (campaign.ab_auto_winner !== false) {
      const { data } = await admin.rpc('campaign_insights', { p_campaign: campaign.id });
      const rows = ((data as { steps?: { step: number; variant: number; sent: number; replied: number }[] } | null)?.steps ?? []).filter(r => r.step === step.position && r.variant < versions.length);
      if (rows.length === versions.length && rows.every(r => r.sent >= 30)) best = rows.reduce((a, b) => (b.replied / b.sent > a.replied / a.sent ? b : a)).variant;
    }
    cached = { at: Date.now(), best };
    winnerCache.set(key, cached);
  }
  const index = cached.best !== null && Math.random() < 0.9 ? cached.best : Math.floor(Math.random() * versions.length);
  return { index, ...versions[index]! };
}

/* ---------- Inbox health warnings (never pauses) ---------- */

/**
 * Watches each inbox for trouble (many bounces, or warm-up mail landing in spam) and WARNS — it never turns an
 * inbox off. The warning shows on the Inboxes page and is sent once as an alert; it clears itself when things improve.
 * Bounced addresses are already blocked forever, so the same address can never bounce twice.
 */
export async function runHealthCheck() {
  const log: string[] = [];
  const { data } = await admin.rpc('inbox_health');
  const health = new Map(((data ?? []) as { inbox_id: string; sent_24h: number; bounced_24h: number; warm_inbox: number; warm_spam: number }[]).map(h => [h.inbox_id, h]));
  const { data: inboxes } = await admin.from('inboxes').select('id,user_id,email,paused_reason,limit_paused_until').eq('status', 'connected');
  for (const inbox of (inboxes ?? []) as { id: string; user_id: string; email: string; paused_reason: string | null; limit_paused_until: string | null }[]) {
    if (inbox.limit_paused_until) {
      // Stopped because Gmail reported its sending limit: turn it back on once the 24 hours are over.
      if (new Date(inbox.limit_paused_until).getTime() <= Date.now()) {
        await admin.from('inboxes').update({ active: true, limit_paused_until: null, paused_reason: null }).eq('id', inbox.id);
        log.push(`${inbox.email}: sending limit pause over, turned back on`);
      }
      continue;
    }
    const h = health.get(inbox.id);
    let warning: string | null = null;
    if (h && h.bounced_24h >= 10 && h.bounced_24h / Math.max(h.sent_24h, 1) > 0.1) warning = `Heads up: more than 10% of this inbox’s emails bounced in the last 24 hours. Still sending — run “Deep verify emails” on your lists to keep this inbox healthy.`;
    const warm = h ? h.warm_inbox + h.warm_spam : 0;
    if (h && warm >= 10 && h.warm_spam / warm > 0.4) warning = `Heads up: over 40% of warm-up emails landed in Spam. Still sending — keep warm-up on and send a little less from this inbox for a few days.`;
    if (warning === inbox.paused_reason) continue;
    await admin.from('inboxes').update({ paused_reason: warning }).eq('id', inbox.id);
    if (warning) {
      await sendAlert(inbox.user_id, `⚠️ ${inbox.email} needs attention`, warning).catch(() => undefined);
      log.push(`${inbox.email}: ${warning}`);
    }
  }
  return log;
}

/* ---------- Do-not-contact ---------- */

/** Adds emails or whole domains (@brand.com) to the do-not-contact list and stops any running sequences to them. */
export async function suppress(db: SupabaseClient, userId: string, values: string[], reason: string) {
  const clean = [...new Set(values.map(v => v.trim().toLowerCase()).filter(v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) || /^@[^\s@]+\.[^\s@]+$/.test(v)))];
  if (!clean.length) return { added: 0 };
  const { error } = await db.from('suppressions').upsert(clean.map(value => ({ user_id: userId, value, reason })), { onConflict: 'user_id,value' });
  if (error) throw new Error(error.message);
  const emails = clean.filter(v => !v.startsWith('@'));
  if (emails.length) await db.from('contacts').update({ status: 'unsubscribed' }).eq('status', 'active').in('email', emails);
  for (const domain of clean.filter(v => v.startsWith('@'))) await db.from('contacts').update({ status: 'unsubscribed' }).eq('status', 'active').ilike('email', `%${domain}`);
  return { added: clean.length };
}
