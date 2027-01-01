// Server-only outreach logic: campaigns, sending engine, reply detection and owner replies.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/integrations/supabase/types';
import { supabaseAdmin as admin } from '@/integrations/supabase/client.server';
import { sendMail, readGmail, mailError, warmupMaintain } from './mail.server';
import { warmupMessage, warmupReply } from './warmup-content';
import { pickVariant } from './growth.server';
import { personalize, classifyReply } from './outreach-rules';
import { createSendGuard } from './send-guard';

type Db = SupabaseClient<Database>;
type Row<T extends keyof Database['public']['Tables']> = Database['public']['Tables'][T]['Row'];

const newMessageId = (email: string) => `<${crypto.randomUUID()}@${email.split('@')[1] ?? 'gmail.com'}>`;
const withRe = (subject: string) => (/^re:/i.test(subject.trim()) ? subject.trim() : `Re: ${subject.trim()}`);
const isAuthFailure = (error: unknown) => /535|534|authentication|invalid credentials|login failed|IMAP authentication/i.test(error instanceof Error ? error.message : '');
/** Gmail (or another provider) saying this account has hit its sending limit — the only reason an inbox is ever stopped automatically. */
export const isSendingLimit = (error: unknown) => /5\.4\.5|sending (quota|limit)|daily (user )?sending|quota exceeded|limit exceeded|exceeded (the|your) .*limit|reached (a|the|its|your) .*limit|too many (messages|emails|recipients)|rate limit|4\.7\.28/i.test(error instanceof Error ? error.message : String(error ?? ''));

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

type Slot = { campaign_id: string; inbox_id: string };

/** Per-inbox safety cap over every email sent (first emails and follow-ups, all campaigns together). See send-guard.ts. */
function newSendGuard() {
  let limits: Map<string, number> | null = null;
  return createSendGuard({
    dailyLimit: async inboxId => {
      if (!limits) {
        const { data, error } = await admin.from('inboxes').select('id,daily_limit');
        if (error) throw new Error(error.message);
        limits = new Map((data ?? []).map(r => [r.id, r.daily_limit]));
      }
      return limits.get(inboxId) ?? 200;
    },
    counts: async inboxId => {
      const since = (ms: number) => new Date(Date.now() - ms).toISOString();
      const [hour, day] = await Promise.all([
        admin.from('sent_emails').select('id', { count: 'exact', head: true }).eq('inbox_id', inboxId).gte('sent_at', since(3600_000)),
        admin.from('sent_emails').select('id', { count: 'exact', head: true }).eq('inbox_id', inboxId).gte('sent_at', since(86400_000)),
      ]);
      const failed = hour.error ?? day.error;
      if (failed) throw new Error(failed.message);
      return { lastHour: hour.count ?? 0, last24h: day.count ?? 0 };
    },
  });
}

export async function runScheduler(budgetMs = 40000, lanes = 4) {
  const started = Date.now();
  const log: string[] = [];
  const guard = newSendGuard();
  const held = new Set<string>();
  while (Date.now() - started < budgetMs) {
    const { data: slots, error } = await rpc<Slot[]>('due_send_slots', { p_limit: lanes * 3 });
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
      const batch: Slot[] = [];
      for (const slot of slots.slice(i, i + lanes)) {
        const verdict = await guard.check(slot.inbox_id);
        if (verdict.ok) { batch.push(slot); continue; }
        // Over the cap (or the counts couldn't be read): push this inbox's turn back so it is not picked again straight away.
        await admin.from('campaign_inboxes').update({ next_send_at: new Date(Date.now() + verdict.waitSeconds * 1000).toISOString() } as never).eq('campaign_id', slot.campaign_id).eq('inbox_id', slot.inbox_id);
        if (!held.has(slot.inbox_id)) { held.add(slot.inbox_id); log.push(`inbox ${slot.inbox_id.slice(0, 8)} held back (${verdict.reason} cap)`); }
      }
      const results = await Promise.all(batch.map(async slot => {
        const { data: claim } = await rpc<Claim>('claim_send_slot', { p_campaign: slot.campaign_id, p_inbox: slot.inbox_id });
        if (!claim) return null;
        const result = await sendStep(claim);
        if (result.includes(' → ')) guard.recordSent(slot.inbox_id); // only a real send has "inbox → contact"
        return result;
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
  const version = await pickVariant(campaign, step);
  const firstSubject = enrollment.thread_subject ?? personalize(enrollment.step_position === 0 ? version.subject : steps[0]?.subject ?? step.subject, fields);
  const subject = enrollment.step_position === 0 ? firstSubject : withRe(firstSubject);
  const body = personalize(version.body, fields);
  const messageId = newMessageId(inbox.email);
  const references = [enrollment.references_header, enrollment.last_message_id].filter(Boolean).join(' ').trim();
  try {
    await sendMail(inbox, password, { to: contact.email, subject, body, messageId, ...(enrollment.last_message_id ? { inReplyTo: enrollment.last_message_id, references } : {}) });
  } catch (error) {
    const message = mailError(error);
    if (isSendingLimit(error)) {
      // Gmail says the daily limit is reached: stop this inbox for 24 hours, then it turns back on by itself.
      // The email was not sent, so it stays in the queue and goes out later (from this or another inbox).
      const until = new Date(Date.now() + 24 * 3600_000);
      await admin.from('inboxes').update({ active: false, limit_paused_until: until.toISOString(), paused_reason: `Gmail says this inbox reached its sending limit. Paused for 24 hours — it turns back on by itself at ${until.toUTCString().slice(5, 22)} UTC.` } as never).eq('id', inbox.id);
      await admin.from('enrollments').update({ status: 'pending', error_message: null, ...(enrollment.step_position === 0 ? { inbox_id: null } : {}) } as never).eq('id', enrollment.id);
      return `${inbox.email}: sending limit reached, paused for 24 hours`;
    }
    await admin.from('enrollments').update({ status: 'error', error_message: message }).eq('id', enrollment.id);
    if (isAuthFailure(error)) await admin.from('inboxes').update({ status: 'error', error_message: message }).eq('id', inbox.id);
    return `${inbox.email} failed: ${message}`;
  }
  const next = steps.find(s => s.position === step.position + 1);
  await Promise.all([
    untyped.from('sent_emails').insert({ user_id: enrollment.user_id, inbox_id: inbox.id, campaign_id: campaign.id, contact_id: contact.id, enrollment_id: enrollment.id, step_position: step.position, variant: version.index, recipient: contact.email, subject, body, message_id: messageId, in_reply_to: enrollment.last_message_id, references_header: references }),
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

export async function checkReplies(budgetMs = 25000, userId?: string) {
  const started = Date.now();
  const log: string[] = [];
  let query = admin.from('inboxes').select('*').eq('active', true).eq('status', 'connected');
  if (userId) query = query.eq('user_id', userId);
  const { data: inboxes } = await query.order('last_checked_at', { ascending: true, nullsFirst: true });
  const { data: everyInbox } = await admin.from('inboxes').select('email,user_id');
  // Each account's own inboxes (warm-up traffic) are never prospects for that account.
  const ownBy = new Map<string, Set<string>>();
  for (const i of everyInbox ?? []) { const set = ownBy.get(i.user_id) ?? new Set<string>(); set.add(i.email.toLowerCase()); ownBy.set(i.user_id, set); }
  for (const inbox of inboxes ?? []) {
    if (Date.now() - started > budgetMs) break;
    try {
      const password = await passwordFor(inbox.id);
      const result = await readGmail(inbox.email, password, Number(inbox.imap_uid), inbox.imap_validity, inbox as never);
      let saved = 0;
      for (const { parsed } of result.messages) saved += await handleIncoming(inbox, parsed as never, ownBy.get(inbox.user_id) ?? new Set());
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

async function handleIncoming(inbox: Row<'inboxes'>, mail: Parsed, own: Set<string>) {
  const from = (mail.from?.address ?? '').toLowerCase();
  if (!from || own.has(from)) return 0; // our own inboxes (warm-up traffic) are never prospects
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

/* ---------------- Inbox warm-up ----------------
 * Connected inboxes with warm-up on send short, natural emails to your OTHER connected inboxes,
 * ramping up daily (3, 5, 7 ... up to the inbox's warm-up max). The receiving inbox finds each one,
 * moves it out of Spam if needed, marks it read + important, and replies to about half of them.
 * This builds the sending reputation Gmail uses to decide Inbox vs Spam.
 */
type WarmInbox = Row<'inboxes'> & { warmup_enabled: boolean; warmup_started_at: string | null; warmup_max_per_day: number };
type WarmRow = { id: string; user_id: string; from_inbox: string; to_inbox: string; message_id: string; subject: string; is_reply: boolean; sent_at: string; landed: string | null; reply_planned: boolean; replied: boolean };
const untyped = admin as unknown as SupabaseClient;

function lagosHour(d = new Date()) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Lagos', hour: 'numeric', hourCycle: 'h23' }).format(d));
}

export async function runWarmup(budgetMs = 40000) {
  const started = Date.now();
  const log: string[] = [];
  const { data } = await untyped.from('inboxes').select('*').eq('active', true).eq('status', 'connected');
  const inboxes = (data ?? []) as WarmInbox[];
  const byId = new Map(inboxes.map(i => [i.id, i]));
  if (!inboxes.some(i => i.warmup_enabled)) return log;
  if (inboxes.length < 2) return ['Warm-up needs at least 2 connected inboxes.'];

  // 1) Receiving side: rescue from spam, mark important, reply.
  const { data: pendingData } = await untyped.from('warmup_emails').select('*').is('landed', null)
    .lte('sent_at', new Date(Date.now() - 60_000).toISOString()).gte('sent_at', new Date(Date.now() - 3 * 86400000).toISOString()).limit(200);
  const pending = (pendingData ?? []) as WarmRow[];
  const groups = new Map<string, WarmRow[]>();
  for (const row of pending) groups.set(row.to_inbox, [...(groups.get(row.to_inbox) ?? []), row]);
  for (const [inboxId, rows] of groups) {
    if (Date.now() - started > budgetMs) break;
    const inbox = byId.get(inboxId);
    if (!inbox) continue;
    try {
      const found = await warmupMaintain(inbox.email, await passwordFor(inbox.id), rows.map(r => r.message_id), inbox as never);
      for (const row of rows) {
        const where = found[row.message_id];
        const old = Date.now() - new Date(row.sent_at).getTime() > 30 * 60_000;
        if (where || old) await untyped.from('warmup_emails').update({ landed: where ?? 'unknown', checked_at: new Date().toISOString() }).eq('id', row.id);
        if (where === 'spam') log.push(`${inbox.email}: rescued a warm-up email from Spam`);
        const sender = byId.get(row.from_inbox);
        if (where && row.reply_planned && !row.replied && sender) {
          const messageId = newMessageId(inbox.email);
          await sendMail(inbox, await passwordFor(inbox.id), { to: sender.email, subject: withRe(row.subject), body: warmupReply(inbox.sender_name), messageId, inReplyTo: row.message_id, references: row.message_id });
          await untyped.from('warmup_emails').insert({ user_id: inbox.user_id, from_inbox: inbox.id, to_inbox: sender.id, message_id: messageId, subject: withRe(row.subject), is_reply: true });
          await untyped.from('warmup_emails').update({ replied: true }).eq('id', row.id);
        }
      }
    } catch (error) {
      log.push(`${inbox.email}: warm-up check failed (${mailError(error)})`);
    }
  }

  // 2) Sending side: spread today's warm-up emails between 7:00 and 21:00 Lagos time.
  const hour = lagosHour();
  if (hour < 7 || hour >= 21) return log;
  const dayStart = new Date(Date.now() - 20 * 3600_000).toISOString();
  const { data: todayData } = await untyped.from('warmup_emails').select('from_inbox').eq('is_reply', false).gte('sent_at', dayStart);
  const sentToday = new Map<string, number>();
  for (const r of (todayData ?? []) as { from_inbox: string }[]) sentToday.set(r.from_inbox, (sentToday.get(r.from_inbox) ?? 0) + 1);
  for (const inbox of inboxes.filter(i => i.warmup_enabled)) {
    if (Date.now() - started > budgetMs) break;
    const day = Math.max(0, Math.floor((Date.now() - new Date(inbox.warmup_started_at ?? Date.now()).getTime()) / 86400000));
    const target = Math.min(inbox.warmup_max_per_day, 3 + 2 * day);
    const remaining = target - (sentToday.get(inbox.id) ?? 0);
    if (remaining <= 0) continue;
    const ticksLeft = Math.max(1, (21 - hour) * 12);
    if (Math.random() > remaining / ticksLeft) continue;
    const others = inboxes.filter(i => i.id !== inbox.id && i.user_id === inbox.user_id); // warm-up stays inside each account
    if (!others.length) continue;
    const to = others[Math.floor(Math.random() * others.length)]!;
    const { subject, body } = warmupMessage(inbox.sender_name, to.sender_name);
    const messageId = newMessageId(inbox.email);
    try {
      await sendMail(inbox, await passwordFor(inbox.id), { to: to.email, subject, body, messageId });
      await untyped.from('warmup_emails').insert({ user_id: inbox.user_id, from_inbox: inbox.id, to_inbox: to.id, message_id: messageId, subject, reply_planned: Math.random() < 0.45 });
      log.push(`${inbox.email} → ${to.email} (warm-up)`);
    } catch (error) {
      log.push(`${inbox.email}: warm-up send failed (${mailError(error)})`);
    }
  }
  return log;
}

/* ---------------- Email verification ----------------
 * Checks addresses without sending anything: format, disposable domains, and whether the
 * domain has a mail server (MX record) using public DNS. Invalid contacts are marked "invalid"
 * so campaigns skip them, which keeps bounce rates (and spam risk) down.
 */
const DISPOSABLE = new Set(['mailinator.com', 'guerrillamail.com', '10minutemail.com', 'tempmail.com', 'temp-mail.org', 'yopmail.com', 'trashmail.com', 'getnada.com', 'sharklasers.com', 'dispostable.com', 'maildrop.cc', 'throwawaymail.com', 'fakeinbox.com', 'mintemail.com', 'mohmal.com', 'emailondeck.com']);
const ROLE = /^(info|admin|support|sales|contact|hello|help|office|team|billing|noreply|no-reply|webmaster|marketing|hr|jobs|careers)@/i;
const SYNTAX = /^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i;

async function hasMailServer(domain: string) {
  const ask = async (type: string) => {
    const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=${type}`, { headers: { accept: 'application/dns-json' } });
    if (!res.ok) throw new Error('DNS lookup failed');
    const json = await res.json() as { Status: number; Answer?: { type: number; data: string }[] };
    return json;
  };
  const mx = await ask('MX');
  if (mx.Status === 3) return false; // domain does not exist
  if (mx.Answer?.some(a => a.type === 15 && !/^0 \.?$/.test(a.data))) return true;
  const a = await ask('A');
  return !!a.Answer?.some(r => r.type === 1);
}

export async function verifyContacts(db: Db, listId: string) {
  const { data: contacts, error } = await db.from('contacts').select('id,email').eq('list_id', listId).is('email_check' as never, null).limit(300);
  if (error) throw new Error(error.message);
  const rows = contacts ?? [];
  const domains = [...new Set(rows.map(c => c.email.split('@')[1]?.toLowerCase() ?? ''))].filter(Boolean).slice(0, 35);
  const mail = new Map<string, boolean>();
  await Promise.all(domains.map(async d => { try { mail.set(d, DISPOSABLE.has(d) ? false : await hasMailServer(d)); } catch { /* try again next round */ } }));
  const buckets: Record<string, string[]> = { valid: [], role: [], bad_syntax: [], disposable: [], no_mail_server: [] };
  for (const c of rows) {
    const domain = c.email.split('@')[1]?.toLowerCase() ?? '';
    if (!SYNTAX.test(c.email)) buckets['bad_syntax']!.push(c.id);
    else if (DISPOSABLE.has(domain)) buckets['disposable']!.push(c.id);
    else if (!mail.has(domain)) continue;
    else if (!mail.get(domain)) buckets['no_mail_server']!.push(c.id);
    else buckets[ROLE.test(c.email) ? 'role' : 'valid']!.push(c.id);
  }
  const contactsTable = db as unknown as SupabaseClient;
  for (const [check, ids] of Object.entries(buckets)) {
    if (!ids.length) continue;
    const invalid = check === 'bad_syntax' || check === 'disposable' || check === 'no_mail_server';
    const { error: e } = await contactsTable.from('contacts').update(invalid ? { email_check: check, status: 'invalid' } : { email_check: check }).in('id', ids);
    if (e) throw new Error(e.message);
  }
  const { count } = await contactsTable.from('contacts').select('id', { count: 'exact', head: true }).eq('list_id', listId).is('email_check', null);
  return { checked: Object.values(buckets).reduce((n, a) => n + a.length, 0), invalid: buckets['bad_syntax']!.length + buckets['disposable']!.length + buckets['no_mail_server']!.length, risky: buckets['role']!.length, remaining: count ?? 0 };
}
