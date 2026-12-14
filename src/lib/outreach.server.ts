// Server-only outreach logic: campaigns, sending engine, reply detection and owner replies.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/integrations/supabase/types';
import { supabaseAdmin as admin } from '@/integrations/supabase/client.server';
import { sendMail, readGmail, mailError } from './mail.server';
import { personalize, classifyReply } from './outreach-rules';

type Db = SupabaseClient<Database>;
type Row<T extends keyof Database['public']['Tables']> = Database['public']['Tables'][T]['Row'];

const newMessageId = (email: string) => `<${crypto.randomUUID()}@${email.split('@')[1] ?? 'gmail.com'}>`;
const withRe = (subject: string) => (/^re:/i.test(subject.trim()) ? subject.trim() : `Re: ${subject.trim()}`);
const isAuthFailure = (error: unknown) => /535|534|authentication|invalid credentials|login failed|IMAP authentication/i.test(error instanceof Error ? error.message : '');

async function passwordFor(inboxId: string) {
  const { data, error } = await admin.from('inbox_secrets').select('app_password').eq('inbox_id', inboxId).single();
  if (error || !data) throw new Error('No App Password saved for this inbox.');
  return data.app_password;
}

/* ---------------- Campaigns ---------------- */

export async function saveCampaignTransaction(db: Db, _userId: string, data: Record<string, unknown>) {
  const { data: id, error } = await db.rpc('save_campaign', { p_data: data as never });
  if (error) throw new Error(error.message);
  return { id: id as string };
}

export async function changeCampaignState(db: Db, _userId: string, id: string, state: 'active' | 'paused') {
  if (state === 'active') {
    const { error } = await db.rpc('launch_campaign', { p_id: id });
    if (error) throw new Error(error.message);
  } else {
    const { error } = await db.from('campaigns').update({ state: 'paused' }).eq('id', id).eq('state', 'active');
    if (error) throw new Error(error.message);
  }
  return { ok: true };
}

/* ---------------- Owner reply from the Replies page ---------------- */

export async function sendOwnerReply(db: Db, userId: string, replyId: string, body: string) {
  const { data: reply, error } = await db.from('replies').select('*').eq('id', replyId).single();
  if (error || !reply) throw new Error('Reply not found.');
  const { data: inbox } = await admin.from('inboxes').select('*').eq('id', reply.inbox_id).eq('user_id', userId).single();
  if (!inbox) throw new Error('The inbox for this conversation no longer exists.');
  const password = await passwordFor(inbox.id);
  const messageId = newMessageId(inbox.email);
  const references = [reply.references_header, reply.message_id].filter(Boolean).join(' ').trim();
  const subject = withRe(reply.subject || '');
  try {
    await sendMail(inbox, password, { to: reply.from_email, subject, body, messageId, inReplyTo: reply.message_id, references });
  } catch (e) {
    throw new Error(mailError(e));
  }
  await admin.from('sent_emails').insert({ user_id: userId, inbox_id: inbox.id, campaign_id: reply.campaign_id, contact_id: reply.contact_id, recipient: reply.from_email, subject, body, message_id: messageId, in_reply_to: reply.message_id, references_header: references });
  await admin.from('replies').update({ unread: false }).eq('id', reply.id);
  return { ok: true };
}

export async function loadThread(db: Db, replyId: string) {
  const { data: reply, error } = await db.from('replies').select('*').eq('id', replyId).single();
  if (error || !reply) throw new Error('Reply not found.');
  const [sent, received] = await Promise.all([
    db.from('sent_emails').select('id,subject,body,sent_at,recipient').eq('inbox_id', reply.inbox_id).eq('recipient', reply.from_email).order('sent_at').limit(50),
    db.from('replies').select('id,subject,body,received_at,from_email').eq('inbox_id', reply.inbox_id).eq('from_email', reply.from_email).order('received_at').limit(50),
  ]);
  const items = [
    ...(sent.data ?? []).map(m => ({ id: m.id, mine: true, subject: m.subject, body: m.body, at: m.sent_at })),
    ...(received.data ?? []).map(m => ({ id: m.id, mine: false, subject: m.subject, body: m.body, at: m.received_at })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  if (reply.unread) await db.from('replies').update({ unread: false }).eq('id', reply.id);
  return { reply, items };
}

/* ---------------- Sending engine ----------------
 * Round-robin "spread" sending: every inbox in a campaign has its own slot time
 * (campaign_inboxes.next_send_at). When a slot is due, that inbox sends ONE email,
 * then its slot moves forward by the campaign's interval. Slots are staggered at
 * launch, so inboxes take turns: A, B, C, A, B, C... until the target is reached.
 */

type Claim = { enrollment: Row<'enrollments'>; contact: Row<'contacts'>; steps: Row<'campaign_steps'>[]; inbox: Row<'inboxes'>; campaign: Row<'campaigns'>; password: string };
const rpc = <T,>(fn: string, args?: object) => (admin.rpc as unknown as (this: unknown, fn: string, args?: object) => Promise<{ data: T | null; error: { message: string } | null }>).call(admin, fn, args);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export async function runScheduler(budgetMs = 40000, lanes = 4) {
  const started = Date.now();
  const log: string[] = [];
  while (Date.now() - started < budgetMs) {
    const { data: slots, error } = await rpc<{ campaign_id: string; inbox_id: string }[]>('due_send_slots', { p_limit: lanes * 3 });
    if (error) { log.push(`error: ${error.message}`); break; }
    if (!slots?.length) {
      const { data: wait } = await rpc<number>('seconds_until_next_slot');
      const ms = wait == null ? Infinity : Math.max(500, wait * 1000);
      if (Date.now() - started + ms > budgetMs) break;
      await sleep(ms);
      continue;
    }
    // Run up to `lanes` inboxes at the same time; each sends exactly one email per slot.
    for (let i = 0; i < slots.length; i += lanes) {
      const batch = slots.slice(i, i + lanes);
      const results = await Promise.all(batch.map(async slot => {
        const { data: claim } = await rpc<Claim>('claim_send_slot', { p_campaign: slot.campaign_id, p_inbox: slot.inbox_id });
        if (!claim) return null;
        return sendStep(claim);
      }));
      for (const r of results) if (r) log.push(r);
      if (Date.now() - started > budgetMs) break;
    }
  }
  await rpc('complete_finished_campaigns');
  return log;
}

async function sendStep({ enrollment, contact, steps, inbox, campaign, password }: Claim) {
  const step = steps.find(s => s.position === enrollment.step_position);
  if (!step) {
    await admin.from('enrollments').update({ status: 'completed' }).eq('id', enrollment.id);
    return 'nothing left to send';
  }
  const fields = { ...(contact.custom_fields as Record<string, unknown>), email: contact.email, first_name: contact.first_name, last_name: contact.last_name, company: contact.company, website: contact.website };
  const firstSubject = enrollment.thread_subject ?? personalize(steps[0]?.subject ?? step.subject, fields);
  const subject = enrollment.step_position === 0 ? personalize(step.subject, fields) : withRe(firstSubject);
  const body = personalize(step.body, fields);
  const messageId = newMessageId(inbox.email);
  const references = [enrollment.references_header, enrollment.last_message_id].filter(Boolean).join(' ').trim();
  try {
    await sendMail(inbox, password, { to: contact.email, subject, body, messageId, ...(enrollment.last_message_id ? { inReplyTo: enrollment.last_message_id, references } : {}) });
  } catch (error) {
    const message = mailError(error);
    await admin.from('enrollments').update({ status: 'error', error_message: message }).eq('id', enrollment.id);
    if (isAuthFailure(error)) await admin.from('inboxes').update({ status: 'error', error_message: message }).eq('id', inbox.id);
    return `${inbox.email} failed: ${message}`;
  }
  const next = steps.find(s => s.position === step.position + 1);
  await Promise.all([
    admin.from('sent_emails').insert({ user_id: enrollment.user_id, inbox_id: inbox.id, campaign_id: campaign.id, contact_id: contact.id, enrollment_id: enrollment.id, step_position: step.position, recipient: contact.email, subject, body, message_id: messageId, in_reply_to: enrollment.last_message_id, references_header: references }),
    admin.from('enrollments').update(next
      ? { status: 'pending', step_position: next.position, due_at: new Date(Date.now() + next.wait_days * 86400000).toISOString(), last_message_id: messageId, references_header: references ? `${references} ${messageId}` : messageId, thread_subject: firstSubject, error_message: null }
      : { status: 'completed', last_message_id: messageId, thread_subject: firstSubject, error_message: null }).eq('id', enrollment.id),
  ]);
  return `${inbox.email} → ${contact.email} (email ${step.position + 1})`;
}

/* ---------------- Reply detection ---------------- */

const ids = (value: string | undefined | null) => (value ?? '').match(/<[^<>\s]+>/g) ?? [];
const stripQuoted = (text: string) => {
  const cut = text.search(/\n(On .{5,200}wrote:|-{2,}\s*Original Message|From: .+\nSent: )/i);
  return (cut > 0 ? text.slice(0, cut) : text).replace(/\n>.*$/gm, '').trim();
};

export async function checkReplies(budgetMs = 25000) {
  const started = Date.now();
  const log: string[] = [];
  const { data: inboxes } = await admin.from('inboxes').select('*').eq('active', true).eq('status', 'connected').order('last_checked_at', { ascending: true, nullsFirst: true });
  for (const inbox of inboxes ?? []) {
    if (Date.now() - started > budgetMs) break;
    try {
      const password = await passwordFor(inbox.id);
      const result = await readGmail(inbox.email, password, Number(inbox.imap_uid), inbox.imap_validity);
      let saved = 0;
      for (const { parsed } of result.messages) saved += await handleIncoming(inbox, parsed as never);
      await admin.from('inboxes').update({ imap_uid: result.uid, imap_validity: result.validity, last_checked_at: new Date().toISOString() }).eq('id', inbox.id);
      log.push(`${inbox.email}: ${result.messages.length} new, ${saved} replies`);
    } catch (error) {
      const message = mailError(error);
      await admin.from('inboxes').update({ last_checked_at: new Date().toISOString(), ...(isAuthFailure(error) ? { status: 'error', error_message: message } : {}) }).eq('id', inbox.id);
      log.push(`${inbox.email}: ${message}`);
    }
  }
  return log;
}

type Parsed = { from?: { address?: string }; subject?: string; messageId?: string; inReplyTo?: string; references?: string; headers?: { key: string; value: string }[]; text?: string; html?: string; date?: string };

async function handleIncoming(inbox: Row<'inboxes'>, mail: Parsed) {
  const from = (mail.from?.address ?? '').toLowerCase();
  if (!from || from === inbox.email.toLowerCase()) return 0;
  const headers = Object.fromEntries((mail.headers ?? []).map(h => [h.key.toLowerCase(), h.value]));
  const subject = mail.subject ?? '';
  const text = mail.text ?? (mail.html ?? '').replace(/<[^>]+>/g, ' ');
  const kind = classifyReply(from, subject, headers);

  if (kind === 'bounce') {
    const candidates = [...new Set((text.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) ?? []).map(e => e.toLowerCase()))].filter(e => e !== inbox.email.toLowerCase());
    if (!candidates.length) return 0;
    const { data: sent } = await admin.from('sent_emails').select('recipient').eq('inbox_id', inbox.id).in('recipient', candidates).limit(5);
    for (const recipient of new Set((sent ?? []).map(s => s.recipient))) await admin.from('contacts').update({ status: 'bounced' }).eq('user_id', inbox.user_id).eq('email', recipient).eq('status', 'active');
    return 0;
  }
  if (kind === 'auto') return 0;

  // Match to something we sent: by thread headers first, then by sender address.
  const threadIds = [...ids(mail.inReplyTo), ...ids(mail.references)];
  let match: Row<'sent_emails'> | null = null;
  if (threadIds.length) {
    const { data } = await admin.from('sent_emails').select('*').eq('inbox_id', inbox.id).in('message_id', threadIds).order('sent_at', { ascending: false }).limit(1);
    match = data?.[0] ?? null;
  }
  if (!match) {
    const { data } = await admin.from('sent_emails').select('*').eq('inbox_id', inbox.id).eq('recipient', from).order('sent_at', { ascending: false }).limit(1);
    match = data?.[0] ?? null;
  }
  if (!match) return 0; // not part of any outreach conversation

  const messageId = mail.messageId || `<${crypto.randomUUID()}@unknown>`;
  const { error } = await admin.from('replies').insert({
    user_id: inbox.user_id, inbox_id: inbox.id, contact_id: match.contact_id, campaign_id: match.campaign_id, from_email: from, subject,
    body: stripQuoted(text).slice(0, 50000), message_id: messageId, in_reply_to: mail.inReplyTo ?? null, references_header: (mail.references ?? '').slice(0, 5000),
    received_at: mail.date ? new Date(mail.date).toISOString() : new Date().toISOString(),
  });
  if (error) return 0; // duplicate
  await admin.from('contacts').update({ status: 'replied' }).eq('user_id', inbox.user_id).eq('email', from).eq('status', 'active');
  return 1;
}
