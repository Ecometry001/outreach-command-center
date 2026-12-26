// Server-only: finds interested buyers in the synced Mailbox, and follows up with the ones who went quiet.
// The AI reads each recent conversation once (and again whenever a new message arrives) and decides whether
// the other person is an interested buyer. When an interested buyer hasn't answered for N days after your
// last message, it writes a short follow-up in the same thread: saved as a draft (review mode) or sent (auto mode).
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '@/integrations/supabase/client.server';
import { askJson, ask } from './ai.server';
import { replyInConversation } from './mailbox.server';
import { sendAlert } from './growth.server';

const admin = supabaseAdmin as unknown as SupabaseClient;
export const LEAD_STATUSES = ['interested', 'question', 'not_interested', 'closed', 'neutral', 'ignore'] as const;
const FOLLOW = ['interested', 'question'];
const AUTOMATED = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|notifications?|alerts?|news(letter)?|info@.*(shopify|google|facebook|meta)|billing|receipts?|support@(google|shopify|stripe|paypal))/i;
const AUTOMATED_DOMAIN = /@(.*\.)?(google|googlemail|facebookmail|shopify|stripe|paypal|linkedin|tiktok|amazonses|mailchimp|klaviyo|sendgrid|canva|notion|lovable|github)\.(com|net|io|dev)$/i;

type Settings = { offer: string; followup_enabled: boolean; followup_mode: 'review' | 'auto'; followup_wait_days: number; followup_max: number };
type Msg = { folder: 'inbox' | 'sent'; kind: string; from_email: string; from_name: string; counterpart: string; counterpart_name: string; subject: string; body: string; sent_at: string };
type Lead = { inbox_id: string; thread_key: string; user_id: string; counterpart: string; counterpart_name: string; subject: string; ai_status: string; ai_summary: string; last_outbound_at: string | null; followups_sent: number; last_followup_at: string | null };

const stripQuoted = (text: string) => {
  const cut = text.search(/\n(On .{5,200}wrote:|-{2,}\s*Original Message|From: .+\nSent: |_{5,})/i);
  return (cut > 0 ? text.slice(0, cut) : text).replace(/\n>.*$/gm, '').trim();
};
const day = (iso: string) => new Date(iso).toISOString().slice(0, 10);

async function settings(userId: string): Promise<Settings> {
  const { data } = await admin.from('app_settings').select('offer,followup_enabled,followup_mode,followup_wait_days,followup_max').eq('user_id', userId).maybeSingle();
  return { offer: '', followup_enabled: true, followup_mode: 'review', followup_wait_days: 3, followup_max: 3, ...(data ?? {}) } as Settings;
}

async function threadMessages(inboxId: string, threadKey: string) {
  const { data } = await admin.from('mailbox_messages').select('folder,kind,from_email,from_name,counterpart,counterpart_name,subject,body,sent_at').eq('inbox_id', inboxId).eq('thread_key', threadKey).order('sent_at').limit(200);
  return (data ?? []) as Msg[];
}

function transcript(messages: Msg[]) {
  return messages.filter(m => m.folder === 'sent' || m.kind === 'mail').slice(-8).map(m => `${m.folder === 'sent' ? 'ME' : 'THEM'} (${day(m.sent_at)}): ${stripQuoted(m.body).slice(0, 1500) || '(no text)'}`).join('\n\n---\n\n');
}

/** Step 1: let the AI read new or changed conversations. */
async function analyze(budgetEnd: number, log: string[], userId?: string) {
  const { data: candidates, error } = await (admin.rpc as unknown as (this: unknown, fn: string, a: object) => Promise<{ data: { inbox_id: string; thread_key: string; user_id: string }[] | null; error: { message: string } | null }>).call(admin, 'mailbox_lead_candidates', { p_limit: 15 });
  if (error) { log.push(`scan error: ${error.message}`); return; }
  const { data: inboxes } = await admin.from('inboxes').select('id,email');
  const own = new Set(((inboxes ?? []) as { email: string }[]).map(i => i.email.toLowerCase()));
  let checked = 0, found = 0;
  for (const c of candidates ?? []) {
    if (Date.now() > budgetEnd) break;
    if (userId && c.user_id !== userId) continue;
    const messages = await threadMessages(c.inbox_id, c.thread_key);
    const inbound = messages.filter(m => m.folder === 'inbox' && m.kind === 'mail'); // bounces and auto-replies are not the buyer talking
    const lastIn = inbound.at(-1);
    const lastOut = messages.filter(m => m.folder === 'sent').at(-1);
    const last = messages.filter(m => m.folder === 'sent' || m.kind === 'mail').at(-1);
    if (!lastIn || !last) continue;
    const who = lastIn.from_email;
    const base = {
      inbox_id: c.inbox_id, thread_key: c.thread_key, user_id: c.user_id, counterpart: who, counterpart_name: lastIn.from_name,
      subject: (messages[0]?.subject ?? '').slice(0, 300), last_inbound_at: lastIn.sent_at, last_outbound_at: lastOut?.sent_at ?? null,
      last_from: last.folder === 'sent' ? 'me' : 'them', analyzed_at: new Date().toISOString(), error: null,
    };
    let status = 'ignore', summary = '';
    if (!own.has(who) && !AUTOMATED.test(who) && !AUTOMATED_DOMAIN.test(who)) {
      try {
        const r = await askJson<{ status: string; summary: string }>([
          { role: 'system', content: `You review an email conversation between ME (a freelancer who redesigns online stores, makes product videos and improves e-commerce sites) and THEM. Decide what THEM is right now. Answer only JSON: {"status": one of ${LEAD_STATUSES.join(', ')}, "summary": "max 18 words: who they are and where things stand"}.
interested = they showed real interest (asked for price, demo, call, sample, details, said yes/maybe/later) and no deal has closed. question = they asked something and might buy. not_interested = they declined or asked to stop. closed = the work is agreed/paid/done, or the conversation clearly ended. neutral = a real person but no buying signal. ignore = automated mail, newsletters, notifications, receipts, spam, or personal mail unrelated to selling.` },
          { role: 'user', content: `My offer: ${(await settings(c.user_id)).offer || 'website redesigns and product videos for online stores'}\nSubject: ${base.subject}\n\n${transcript(messages)}` },
        ], 0.3, true);
        status = (LEAD_STATUSES as readonly string[]).includes(r.status) ? r.status : 'neutral';
        summary = String(r.summary ?? '').slice(0, 240);
      } catch (e) {
        log.push(`AI: ${e instanceof Error ? e.message : e}`);
        break; // AI busy or out of credits: try again next run
      }
    }
    const { data: prev } = await admin.from('mailbox_leads').select('last_followup_at,send_now').eq('inbox_id', c.inbox_id).eq('thread_key', c.thread_key).maybeSingle();
    const prevFollowup = (prev as { last_followup_at: string | null; send_now?: boolean } | null)?.last_followup_at;
    const queued = !!(prev as { send_now?: boolean } | null)?.send_now; // a reply already approved for sending must never be wiped
    await admin.from('mailbox_leads').upsert({
      ...base, ai_status: status, ai_summary: summary,
      ...(base.last_from === 'them' && !queued ? { draft_body: null, draft_at: null } : {}),
      ...(prevFollowup && lastIn.sent_at > prevFollowup ? { followups_sent: 0 } : {}), // they answered: the follow-up count starts over
    }, { onConflict: 'inbox_id,thread_key' });
    checked++; if (FOLLOW.includes(status)) found++;
  }
  if (checked) log.push(`AI checked ${checked} conversations, ${found} interested`);
}

async function writeFollowup(lead: Lead, messages: Msg[], s: Settings, senderName: string) {
  const n = lead.followups_sent + 1;
  return ask([
    { role: 'system', content: `You write a short follow-up email from ME to a buyer who showed interest but stopped replying. It is a reply in the same email thread.
Rules: 2 to 4 short sentences, plain text, warm and human, no pressure, no subject line, no greeting cliches like "I hope this email finds you well", no signature or sign-off name (it is added automatically), and NO links, URLs or website addresses at all.
Refer to what they actually said or asked so it feels personal. Follow-up number ${n}: ${n === 1 ? 'a friendly nudge that picks up exactly where you left off' : n === 2 ? 'add one useful new detail or offer a small next step (e.g. a quick demo or sample)' : 'a polite last check-in that makes it easy to say yes or no'}.
Write only the email body.` },
    { role: 'user', content: `My name: ${senderName || 'me'}\nMy offer: ${s.offer || 'website redesigns and product videos for online stores'}\nThem: ${lead.counterpart_name || lead.counterpart}\nWhere things stand: ${lead.ai_summary}\n\nConversation so far:\n${transcript(messages)}` },
  ], 0.7);
}

/** Step 2: follow up with interested buyers who went quiet after your last message. */
async function followUp(budgetEnd: number, log: string[], userId?: string) {
  let query = admin.from('mailbox_leads').select('*').in('ai_status', FOLLOW).eq('paused', false).eq('last_from', 'me').is('draft_body', null).not('last_outbound_at', 'is', null).order('last_outbound_at').limit(40);
  if (userId) query = query.eq('user_id', userId);
  const { data } = await query;
  const drafted = new Map<string, number>();
  let done = 0;
  for (const lead of (data ?? []) as Lead[]) {
    if (Date.now() > budgetEnd || done >= 8) break;
    const s = await settings(lead.user_id);
    if (!s.followup_enabled || lead.followups_sent >= s.followup_max) continue;
    if (Date.now() - new Date(lead.last_outbound_at!).getTime() < s.followup_wait_days * 86400000) continue;
    const { data: inbox } = await admin.from('inboxes').select('status,sender_name').eq('id', lead.inbox_id).maybeSingle();
    if (!inbox || (inbox as { status: string }).status !== 'connected') continue;
    try {
      const body = (await writeFollowup(lead, await threadMessages(lead.inbox_id, lead.thread_key), s, (inbox as { sender_name: string }).sender_name)).trim();
      if (!body) continue;
      if (s.followup_mode === 'auto') {
        await replyInConversation(admin, lead.user_id, lead.inbox_id, lead.thread_key, body);
        await markSent(lead.inbox_id, lead.thread_key, lead.followups_sent);
        log.push(`follow-up ${lead.followups_sent + 1} sent to ${lead.counterpart}`);
      } else {
        await admin.from('mailbox_leads').update({ draft_body: body, draft_at: new Date().toISOString(), error: null }).eq('inbox_id', lead.inbox_id).eq('thread_key', lead.thread_key);
        drafted.set(lead.user_id, (drafted.get(lead.user_id) ?? 0) + 1);
        log.push(`follow-up drafted for ${lead.counterpart}`);
      }
      done++;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await admin.from('mailbox_leads').update({ error: message.slice(0, 300) }).eq('inbox_id', lead.inbox_id).eq('thread_key', lead.thread_key);
      log.push(`${lead.counterpart}: ${message}`);
      if (/AI (is busy|usage limit)/.test(message)) break;
    }
  }
  for (const [user, n] of drafted) await sendAlert(user, '✍️ Follow-ups ready to review', `${n} follow-up${n > 1 ? 's are' : ' is'} ready for buyers who went quiet. Open Mailbox → Follow-ups to send or edit.`).catch(() => undefined);
}

/** Records a follow-up as sent (used by auto mode and by "Send" in review mode). */
export async function markSent(inboxId: string, threadKey: string, previousCount: number) {
  const now = new Date();
  await admin.from('mailbox_leads').update({
    followups_sent: previousCount + 1, last_followup_at: now.toISOString(), last_outbound_at: now.toISOString(), last_from: 'me',
    draft_body: null, draft_at: null, error: null, analyzed_at: new Date(now.getTime() + 5000).toISOString(), // our own message shouldn't trigger a re-check
  }).eq('inbox_id', inboxId).eq('thread_key', threadKey);
}

export async function runLeadFollowups(budgetMs = 40000, userId?: string) {
  const end = Date.now() + budgetMs;
  const log: string[] = [];
  await analyze(end - 12000, log, userId);
  await followUp(end, log, userId);
  return log;
}
