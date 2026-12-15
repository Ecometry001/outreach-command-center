// Server-only: copies each connected inbox's existing mail (Inbox + Sent) into the app,
// groups it into conversations, keeps it up to date, and sends replies from the Mailbox page.
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '@/integrations/supabase/client.server';
import { openMailbox, sendMail, mailError, type MailboxSession, type FetchedMail } from './mail.server';

const admin = supabaseAdmin as unknown as SupabaseClient;
type Folder = 'inbox' | 'sent';
type Inbox = { id: string; user_id: string; email: string; sender_name: string; signature: string; smtp_host?: string; smtp_port?: number; imap_host?: string; imap_port?: number };
type SyncState = { inbox_id: string; folder: Folder; user_id: string; mailbox_name: string | null; validity: string | null; high_uid: number | null; low_uid: number | null; stored: number; total: number | null; done: boolean; error: string | null };

const BATCH = 20;
const NEW_PER_RUN = 200;
const ids = (value: unknown) => (typeof value === 'string' ? value.match(/<[^<>\s]+>/g) ?? [] : []);
const lower = (s: unknown) => (typeof s === 'string' ? s.trim().toLowerCase() : '');
const normSubject = (s: string) => s.replace(/^\s*((re|fwd?|aw|wg|sv|tr)\s*(\[\d+\])?\s*:\s*)+/i, '').trim().toLowerCase();
const isAuthFailure = (error: unknown) => /535|534|authentication|invalid credentials|login failed|IMAP authentication/i.test(error instanceof Error ? error.message : '');

type Address = { name?: string; address?: string; group?: Address[] };
const flatten = (list: Address[] | undefined): Address[] => (list ?? []).flatMap(a => (a.group ? flatten(a.group) : [a])).filter(a => a.address);

async function passwordFor(inboxId: string) {
  const { data } = await admin.from('inbox_secrets').select('app_password').eq('inbox_id', inboxId).single();
  if (!data) throw new Error('No App Password saved for this inbox.');
  return (data as { app_password: string }).app_password;
}

function toRow(inbox: Inbox, folder: Folder, mail: FetchedMail, p: Awaited<ReturnType<MailboxSession['parse']>>) {
  const from = flatten(p.from ? [p.from as unknown as Address] : [])[0];
  const to = flatten([...((p.to ?? []) as unknown as Address[]), ...((p.cc ?? []) as unknown as Address[])]);
  const other = folder === 'inbox' ? from : to.find(a => lower(a.address) !== lower(inbox.email)) ?? to[0];
  const text = (p.text ?? (p.html ?? '').replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, ' ').replace(/<br\s*\/?>|<\/p>|<\/div>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const subject = (p.subject ?? '').slice(0, 500);
  const messageId = p.messageId ?? null;
  const refs = ids(p.references);
  const counterpart = lower(other?.address);
  const threadKey = mail.thread ? `gm:${mail.thread}` : refs[0] ?? ids(p.inReplyTo)[0] ?? messageId ?? `s:${normSubject(subject)}:${counterpart}`;
  const date = new Date(p.date ?? mail.internalDate ?? Date.now());
  return {
    user_id: inbox.user_id, inbox_id: inbox.id, folder, uid: mail.uid, message_id: messageId,
    in_reply_to: ids(p.inReplyTo)[0] ?? null, references_header: (typeof p.references === 'string' ? p.references : '').slice(0, 5000),
    thread_key: threadKey.slice(0, 500), from_email: lower(from?.address), from_name: (from?.name ?? '').slice(0, 200),
    to_emails: to.map(a => lower(a.address)).join(', ').slice(0, 2000), counterpart, counterpart_name: (other?.name ?? '').slice(0, 200),
    subject, snippet: text.replace(/\s+/g, ' ').slice(0, 180), body: text.slice(0, 20000),
    sent_at: (isNaN(date.getTime()) ? new Date() : date).toISOString(), unread: folder === 'inbox' && !mail.seen,
  };
}

/** Fetches the given UIDs and saves them; returns how many new rows were stored. */
async function store(session: MailboxSession, inbox: Inbox, folder: Folder, uids: number[]) {
  const fetched = await session.fetch(uids);
  const rows = [];
  for (const mail of fetched) {
    try { rows.push(toRow(inbox, folder, mail, await session.parse(mail.source))); } catch { /* unreadable message: skip */ }
  }
  if (!rows.length) return 0;
  // A reply sent from the app is saved straight away without a UID; when its copy shows up in Sent, attach the UID instead of duplicating it.
  if (folder === 'sent') {
    const msgIds = rows.map(r => r.message_id).filter(Boolean) as string[];
    if (msgIds.length) {
      const { data: local } = await admin.from('mailbox_messages').select('id,message_id').eq('inbox_id', inbox.id).eq('folder', 'sent').is('uid', null).in('message_id', msgIds);
      for (const l of (local ?? []) as { id: string; message_id: string }[]) {
        const row = rows.find(r => r.message_id === l.message_id);
        if (row) { await admin.from('mailbox_messages').update({ uid: row.uid, thread_key: row.thread_key }).eq('id', l.id); rows.splice(rows.indexOf(row), 1); }
      }
    }
  }
  if (!rows.length) return 0;
  const { data, error } = await admin.from('mailbox_messages').upsert(rows, { onConflict: 'inbox_id,folder,uid', ignoreDuplicates: true }).select('id');
  if (error) throw new Error(error.message);
  return data?.length ?? 0;
}

async function saveState(state: SyncState) {
  await admin.from('mailbox_sync').upsert({ ...state, synced_at: new Date().toISOString() }, { onConflict: 'inbox_id,folder' });
}

async function syncFolder(session: MailboxSession, inbox: Inbox, folder: Folder, limit: number, deadline: number, log: string[]) {
  const { data: existing } = await admin.from('mailbox_sync').select('*').eq('inbox_id', inbox.id).eq('folder', folder).maybeSingle();
  let state: SyncState = (existing as SyncState | null) ?? { inbox_id: inbox.id, folder, user_id: inbox.user_id, mailbox_name: null, validity: null, high_uid: null, low_uid: null, stored: 0, total: null, done: false, error: null };
  const name = folder === 'inbox' ? 'INBOX' : state.mailbox_name ?? await session.sentFolder();
  if (!name) { await saveState({ ...state, error: 'No Sent folder found on this account.', done: true }); return; }
  const selected = await session.select(name);
  if (state.validity && state.validity !== selected.validity) {
    // The server renumbered this folder: start this folder over.
    await admin.from('mailbox_messages').delete().eq('inbox_id', inbox.id).eq('folder', folder);
    state = { ...state, high_uid: null, low_uid: null, stored: 0, done: false };
  }
  state = { ...state, mailbox_name: name, validity: selected.validity, total: selected.exists, error: null };

  let all: number[] | null = null;
  let added = 0;
  if (state.high_uid == null) {
    all = (await session.uids()).sort((a, b) => a - b);
    state.high_uid = all.at(-1) ?? 0;
    state.low_uid = state.high_uid + 1;
  } else {
    // New mail since the last run (oldest first, so the cursor only moves forward).
    const fresh = (await session.uids(`${state.high_uid + 1}:*`)).filter(u => u > (state.high_uid ?? 0)).sort((a, b) => a - b).slice(0, NEW_PER_RUN);
    for (let i = 0; i < fresh.length && Date.now() < deadline; i += BATCH) {
      const batch = fresh.slice(i, i + BATCH);
      const n = await store(session, inbox, folder, batch);
      added += n; state.stored += n; state.high_uid = batch.at(-1)!;
      await saveState(state);
    }
  }

  // History: walk backwards from the newest message until the limit is reached.
  if (!state.done && Date.now() < deadline) {
    const low = state.low_uid ?? 1;
    const older = (low > 1 ? (all ?? await session.uids(`1:${low - 1}`)).filter(u => u < low) : []).sort((a, b) => b - a);
    while (older.length && state.stored < limit && Date.now() < deadline) {
      const batch = older.splice(0, Math.min(BATCH, limit - state.stored));
      const n = await store(session, inbox, folder, batch);
      added += n; state.stored += n; state.low_uid = Math.min(...batch);
      await saveState(state);
    }
    if (!older.length || state.stored >= limit) state.done = true;
  }
  await saveState(state);
  log.push(`${inbox.email} ${folder}: +${added} (${state.stored} saved${state.done ? ', history complete' : ''})`);
}

/** Runs from the engine every minute (and from "Sync now"). Each inbox is claimed so two runs never sync it at once. */
export async function syncHistory(budgetMs = 40000, userId?: string) {
  const started = Date.now();
  const deadline = started + budgetMs;
  const log: string[] = [];
  let query = admin.from('inboxes').select('*').eq('status', 'connected').order('history_synced_at', { ascending: true, nullsFirst: true });
  if (userId) query = query.eq('user_id', userId);
  const { data: inboxes } = await query;
  const limits = new Map<string, number>();
  for (const inbox of (inboxes ?? []) as Inbox[]) {
    if (Date.now() > deadline - 5000) break;
    const cutoff = new Date(Date.now() - 55000).toISOString();
    const { data: claimed } = await admin.from('inboxes').update({ history_synced_at: new Date().toISOString() }).eq('id', inbox.id).or(`history_synced_at.is.null,history_synced_at.lt.${cutoff}`).select('id');
    if (!claimed?.length) { log.push(`${inbox.email}: already syncing`); continue; }
    if (!limits.has(inbox.user_id)) {
      const { data: s } = await admin.from('app_settings').select('history_limit').eq('user_id', inbox.user_id).maybeSingle();
      limits.set(inbox.user_id, (s as { history_limit?: number } | null)?.history_limit ?? 1000);
    }
    let session: MailboxSession | null = null;
    try {
      session = await openMailbox(inbox.email, await passwordFor(inbox.id), inbox);
      for (const folder of ['inbox', 'sent'] as const) await syncFolder(session, inbox, folder, limits.get(inbox.user_id)!, deadline, log);
    } catch (error) {
      const message = mailError(error);
      await admin.from('mailbox_sync').update({ error: message }).eq('inbox_id', inbox.id);
      if (isAuthFailure(error)) await admin.from('inboxes').update({ status: 'error', error_message: message }).eq('id', inbox.id);
      log.push(`${inbox.email}: ${message}`);
    } finally {
      session?.close();
      // Release the claim so the next run (or "Sync now") can continue where this one stopped.
      await admin.from('inboxes').update({ history_synced_at: new Date(Date.now() - 60000).toISOString() }).eq('id', inbox.id);
    }
  }
  return log;
}

export async function reopenHistory(userId: string, limit: number) {
  await admin.from('mailbox_sync').update({ done: false }).eq('user_id', userId).lt('stored', limit).is('error', null);
}

/* ---------------- Reading and replying (called with the signed-in user's client, so RLS applies) ---------------- */

export async function loadConversation(db: SupabaseClient, inboxId: string, threadKey: string) {
  const { data, error } = await db.from('mailbox_messages').select('id,folder,from_email,from_name,to_emails,subject,body,sent_at,unread,message_id').eq('inbox_id', inboxId).eq('thread_key', threadKey).order('sent_at').limit(200);
  if (error) throw new Error(error.message);
  const messages = (data ?? []) as { id: string; folder: Folder; from_email: string; from_name: string; to_emails: string; subject: string; body: string; sent_at: string; unread: boolean; message_id: string | null }[];
  if (messages.some(m => m.unread)) await db.from('mailbox_messages').update({ unread: false }).eq('inbox_id', inboxId).eq('thread_key', threadKey).eq('unread', true);
  return messages;
}

export async function replyInConversation(db: SupabaseClient, userId: string, inboxId: string, threadKey: string, body: string) {
  const { data, error } = await db.from('mailbox_messages').select('*').eq('inbox_id', inboxId).eq('thread_key', threadKey).order('sent_at', { ascending: false }).limit(50);
  if (error) throw new Error(error.message);
  type Row = { folder: string; from_email: string; from_name: string; counterpart: string; counterpart_name: string; subject: string; references_header: string | null; message_id: string | null };
  const thread = (data ?? []) as Row[];
  const last = thread[0];
  if (!last) throw new Error('Conversation not found.');
  const lastIncoming = thread.find(m => m.folder === 'inbox');
  const to = lastIncoming?.from_email || last.counterpart;
  if (!to) throw new Error('Could not tell who to reply to in this conversation.');
  const { data: inbox } = await admin.from('inboxes').select('*').eq('id', inboxId).eq('user_id', userId).single();
  if (!inbox) throw new Error('This inbox is no longer connected.');
  const base = (thread.at(-1)?.subject || last.subject || '').trim();
  const subject = /^re:/i.test(base) ? base : `Re: ${base}`;
  const parent = lastIncoming ?? last;
  const references = [parent.references_header, parent.message_id].filter(Boolean).join(' ').trim().slice(-4000);
  const messageId = `<${crypto.randomUUID()}@${(inbox as Inbox).email.split('@')[1] ?? 'mail'}>`;
  try {
    await sendMail(inbox as Inbox, await passwordFor(inboxId), { to, subject, body, messageId, ...(parent.message_id ? { inReplyTo: parent.message_id, references } : {}) });
  } catch (e) { throw new Error(mailError(e)); }
  const fullBody = body + ((inbox as Inbox).signature ? `\n\n${(inbox as Inbox).signature}` : '');
  await admin.from('mailbox_messages').insert({
    user_id: userId, inbox_id: inboxId, folder: 'sent', uid: null, message_id: messageId, in_reply_to: parent.message_id ?? null, references_header: references,
    thread_key: threadKey, from_email: (inbox as Inbox).email.toLowerCase(), from_name: (inbox as Inbox).sender_name ?? '', to_emails: to, counterpart: to, counterpart_name: lastIncoming?.from_name ?? last.counterpart_name ?? '',
    subject, snippet: body.replace(/\s+/g, ' ').slice(0, 180), body: fullBody.slice(0, 20000), sent_at: new Date().toISOString(), unread: false,
  });
  return { ok: true };
}
