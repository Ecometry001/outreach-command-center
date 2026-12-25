// Owner alerts by email (the Gmail app on the phone shows them as notifications):
// a buyer replied, a campaign went live, a campaign finished sending.
// Alerts go to app_settings.notify_email, sent from the owner's least-used connected inbox.
import type { SupabaseClient } from '@supabase/supabase-js';

const AUTO = /received your|we.ve got your|we have received|automatic|auto-?reply|autoreply|out of (the )?office|support queue|ticket|within (1|one|24|2|48)|business day|anfrage|melden uns|satisf|rate (the|your)|how was your|has been resolved|published on our website|help center|unsubscribe|view in (your )?browser|thank you for (contacting|reaching out to) (us|our)/i;
const APP = 'https://ecometryoutreacher-pro.lovable.app';
let lastRun = 0;

async function send(db: SupabaseClient, userId: string, to: string, subject: string, body: string) {
  const { data: inbs } = await db.from('inboxes').select('id,email').eq('user_id', userId).eq('active', true).eq('status', 'connected');
  const list = (inbs ?? []) as { id: string; email: string }[];
  if (!list.length) return false;
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  let best = list[0]!, bestN = Infinity;
  for (const i of list.slice(0, 60)) {
    const { count } = await db.from('sent_emails').select('id', { count: 'exact', head: true }).eq('inbox_id', i.id).gt('sent_at', since);
    if ((count ?? 0) < bestN) { best = i; bestN = count ?? 0; }
    if (bestN < 50) break;
  }
  const key = `manual:notify-${crypto.randomUUID()}`;
  await db.from('mailbox_messages').insert({ user_id: userId, inbox_id: best.id, folder: 'inbox', thread_key: key, from_email: to, from_name: 'Me', to_emails: '', counterpart: to, counterpart_name: 'Me', subject, body: '(alert)', sent_at: new Date(Date.now() - 60000).toISOString(), notified_at: new Date().toISOString() } as never);
  await db.from('mailbox_leads').insert({ inbox_id: best.id, thread_key: key, user_id: userId, counterpart: to, counterpart_name: 'Me', subject, ai_status: 'other', draft_body: body, draft_at: new Date().toISOString(), send_now: true, paused: false } as never);
  return true;
}

export async function checkAndNotify(db: SupabaseClient) {
  if (Date.now() - lastRun < 50_000) return { skipped: true };
  lastRun = Date.now();
  const { data: owners } = await db.from('app_settings').select('user_id,notify_email').not('notify_email', 'is', null).neq('notify_email', '');
  const out: string[] = [];
  for (const o of (owners ?? []) as { user_id: string; notify_email: string }[]) {
    const to = o.notify_email.trim().toLowerCase();
    const { data: inbs } = await db.from('inboxes').select('id,email').eq('user_id', o.user_id);
    const ours = new Set(((inbs ?? []) as { email: string }[]).map(i => i.email.toLowerCase()));
    // 1) New replies from real people
    const { data: msgs } = await db.from('mailbox_messages').select('id,from_email,from_name,subject,snippet,body,thread_key,in_reply_to,kind')
      .eq('user_id', o.user_id).eq('folder', 'inbox').is('notified_at', null).gt('created_at', new Date(Date.now() - 2 * 86400_000).toISOString()).order('created_at').limit(60);
    const rows = (msgs ?? []) as { id: string; from_email: string; from_name: string; subject: string; snippet: string; body: string; thread_key: string; in_reply_to: string | null; kind: string }[];
    const real = rows.filter(m => m.kind === 'mail' && m.in_reply_to && !ours.has(m.from_email) && m.from_email !== to && !AUTO.test(`${m.subject} ${(m.body || '').slice(0, 400)}`) && !/no-?reply|mailer-daemon|postmaster|notification/i.test(m.from_email));
    if (real.length) {
      const lines = real.slice(0, 15).map(m => `• ${m.from_name || m.from_email} <${m.from_email}>\n  ${m.subject}\n  "${(m.snippet || '').slice(0, 160)}"`).join('\n\n');
      const subject = real.length === 1 ? `New reply: ${real[0]!.from_name || real[0]!.from_email}` : `${real.length} new replies from buyers`;
      if (await send(db, o.user_id, to, subject, `You have ${real.length === 1 ? 'a new reply' : `${real.length} new replies`}:\n\n${lines}\n\nOpen your inbox: ${APP}/mailbox`)) out.push(`${real.length} reply alert(s) to ${to}`);
    }
    if (rows.length) await db.from('mailbox_messages').update({ notified_at: new Date().toISOString() } as never).in('id', rows.map(r => r.id));
    // 2) Campaigns: went live / finished
    const { data: camps } = await db.from('campaigns').select('id,name,state,notified_state').eq('user_id', o.user_id);
    for (const c of (camps ?? []) as { id: string; name: string; state: string; notified_state: string | null }[]) {
      if (c.state === 'active' && c.notified_state !== 'active' && c.notified_state !== 'done') {
        const { count } = await db.from('enrollments').select('id', { count: 'exact', head: true }).eq('campaign_id', c.id).eq('status', 'pending');
        await send(db, o.user_id, to, `Campaign live: ${c.name}`, `Your campaign "${c.name}" is now live and sending.\n\n${count ?? 0} emails are queued.\n\n${APP}/campaigns`);
        await db.from('campaigns').update({ notified_state: 'active' } as never).eq('id', c.id);
        out.push(`live: ${c.name}`);
      } else if (c.state === 'active' && c.notified_state === 'active') {
        const { count: pending } = await db.from('enrollments').select('id', { count: 'exact', head: true }).eq('campaign_id', c.id).in('status', ['pending', 'sending']);
        const { count: total } = await db.from('enrollments').select('id', { count: 'exact', head: true }).eq('campaign_id', c.id);
        if ((total ?? 0) > 0 && (pending ?? 0) === 0) {
          const { count: sent } = await db.from('sent_emails').select('id', { count: 'exact', head: true }).eq('campaign_id', c.id);
          await send(db, o.user_id, to, `Campaign finished: ${c.name}`, `Your campaign "${c.name}" has sent every email.\n\n${sent ?? 0} emails sent in total.\n\n${APP}/campaigns`);
          await db.from('campaigns').update({ notified_state: 'done' } as never).eq('id', c.id);
          out.push(`done: ${c.name}`);
        }
      } else if (c.state !== 'active' && c.notified_state === 'active') {
        await db.from('campaigns').update({ notified_state: c.state } as never).eq('id', c.id);
      }
    }
  }
  return { log: out };
}
