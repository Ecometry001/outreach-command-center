import { createFileRoute } from '@tanstack/react-router';
import { createHash, timingSafeEqual } from 'node:crypto';

// Owner's assistant endpoint: read new buyer replies and queue replies without the database console.
// Auth: "Authorization: Bearer <ops key>". Only the SHA-256 of the key is stored here.
const KEY_SHA256 = '8885145f8d692b93fcf4ea7ab03005df0297ac152bb3058269e85fae604d99ca';
const OWNER = '7b6d5e4e-3c90-48e1-815b-37225ec1ca4e';

const AUTO = /(landed safely|request .{0,20}received|ticket (has been created|id)|auto-?reply|automatic reply|automated response|out of office|abwesenheit|will get back to you|get back to you within|reply within|respond within|we.ve received your|we have received your|wir melden uns|has been received|your ticket)/i;
const QUOTE = /\n(>|On .*wrote:|Am .*schrieb|Le .*a écrit|Il .*ha scritto|El .*escribió|Op .*schreef|-{5,}|发件人|From:|_{5,}|阿里邮箱|在 .*写道|Von:|De :)[\s\S]*/;

function authorized(request: Request) {
  const token = /^Bearer\s+(\S+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!token) return false;
  const got = createHash('sha256').update(token).digest();
  const want = Buffer.from(KEY_SHA256, 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
}

type Body = { task?: string; since?: string; inbox_id?: string; thread_key?: string; thread_keys?: string[]; body?: string; counterpart?: string; counterpart_name?: string; subject?: string; status?: string; include_auto?: boolean };

export const Route = createFileRoute('/api/ops')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!authorized(request)) return new Response('Unauthorized', { status: 401 });
        const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
        const db = supabaseAdmin as unknown as import('@supabase/supabase-js').SupabaseClient;
        const p = (await request.json().catch(() => ({}))) as Body;
        const task = p.task ?? 'replies';

        const { data: inboxRows } = await db.from('inboxes').select('id,email,active,status,paused_reason,limit_paused_until,daily_limit').eq('user_id', OWNER);
        const inboxes = inboxRows ?? [];
        // This key belongs to the site owner: other accounts' inboxes and mail are never reachable with it.
        if (p.inbox_id && !inboxes.some(i => i.id === p.inbox_id)) return Response.json({ error: 'inbox not found' }, { status: 404 });
        const ours = new Set(inboxes.map(i => String(i.email).toLowerCase()));

        if (task === 'replies') {
          const since = p.since ?? new Date(Date.now() - 6 * 3600_000).toISOString();
          const { data: msgs, error } = await db.from('mailbox_messages')
            .select('inbox_id,thread_key,from_email,from_name,subject,body,snippet,sent_at')
            .eq('user_id', OWNER).gt('sent_at', since).order('sent_at', { ascending: false }).limit(1000);
          if (error) return Response.json({ error: error.message }, { status: 500 });
          const inbound = (msgs ?? []).filter(m => m.from_email && !ours.has(String(m.from_email).toLowerCase()) && !/mailer-daemon|postmaster|noreply|no-reply/i.test(m.from_email));
          const domains = [...new Set(inbound.map(m => String(m.from_email).toLowerCase().split('@')[1] ?? '').filter(Boolean))];
          const contacted = new Set<string>();
          for (let i = 0; i < domains.length; i += 40) {
            const chunk = domains.slice(i, i + 40);
            const { data } = await db.from('sent_emails').select('recipient').eq('user_id', OWNER).or(chunk.map(d => `recipient.ilike.%@${d}`).join(',')).limit(2000);
            for (const r of data ?? []) contacted.add(String(r.recipient).toLowerCase().split('@')[1] ?? '');
          }
          const out = inbound.filter(m => contacted.has(String(m.from_email).toLowerCase().split("@")[1] ?? "")).map(m => {
            const text = String(m.body ?? m.snippet ?? '');
            const clean = text.replace(QUOTE, '').replace(/\s+/g, ' ').trim();
            return { at: m.sent_at, from: m.from_email, name: m.from_name, subject: m.subject, inbox_id: m.inbox_id, thread_key: m.thread_key, auto: AUTO.test(text.slice(0, 600)), text: clean.slice(0, 1200) };
          }).filter(m => p.include_auto || !m.auto);
          return Response.json({ since, count: out.length, replies: out });
        }

        if (task === 'thread') {
          const { data } = await db.from('mailbox_messages').select('from_email,subject,body,sent_at')
            .eq('inbox_id', p.inbox_id ?? '').eq('thread_key', p.thread_key ?? '').order('sent_at').limit(30);
          return Response.json({ messages: (data ?? []).map(m => ({ at: m.sent_at, from: m.from_email, mine: ours.has(String(m.from_email).toLowerCase()), text: String(m.body ?? '').replace(QUOTE, '').slice(0, 3000) })) });
        }

        if (task === 'reply') {
          if (!p.inbox_id || !p.thread_key || !p.body || !p.counterpart) return Response.json({ error: 'inbox_id, thread_key, counterpart and body are required' }, { status: 400 });
          const { error } = await db.from('mailbox_leads').upsert({
            inbox_id: p.inbox_id, thread_key: p.thread_key, user_id: OWNER, counterpart: p.counterpart, counterpart_name: p.counterpart_name ?? '',
            subject: p.subject ?? '', ai_status: p.status ?? 'interested', draft_body: p.body, draft_at: new Date().toISOString(), send_now: true, paused: false, error: null,
          }, { onConflict: 'inbox_id,thread_key' });
          if (error) return Response.json({ error: error.message }, { status: 500 });
          return Response.json({ queued: true });
        }

        if (task === 'status') {
          const { data } = await db.from('mailbox_leads').select('counterpart,thread_key,last_outbound_at,error,send_now').eq('user_id', OWNER).in('thread_key', p.thread_keys ?? []);
          return Response.json({ leads: data ?? [] });
        }

        if (task === 'extract') {
          const { extractSite } = await import('@/lib/extractor.server');
          return Response.json(await extractSite(String((p as { url?: string }).url ?? '')));
        }

        if (task === 'fetch') {
          const { fetchPage } = await import('@/lib/extractor.server');
          const r = await fetchPage(String((p as { url?: string }).url ?? ''));
          return Response.json({ status: r.status, url: r.url, text: r.html.slice(0, 400000) });
        }

        if (task === 'tidy') {
          const q = p as { inbox_id?: string; trash?: string[]; star?: string[]; raw?: string };
          const { data: inbox } = await db.from('inboxes').select('*').eq('id', q.inbox_id ?? '').single();
          const { data: secret } = await db.from('inbox_secrets').select('app_password').eq('inbox_id', q.inbox_id ?? '').single();
          if (!inbox || !secret) return Response.json({ error: 'inbox not found' }, { status: 404 });
          const { gmailTidy } = await import('@/lib/gmail-tidy.server');
          try { return Response.json(await gmailTidy(inbox.email, secret.app_password, inbox, (q.trash ?? []).slice(0, 300), (q.star ?? []).slice(0, 100), q.raw ?? '')); }
          catch (e) { return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 }); }
        }

        if (task === 'raw_chunk') {
          const q = p as { inbox_id?: string; thrid?: string; sender?: string; offset?: number; len?: number };
          const { data: inbox } = await db.from('inboxes').select('*').eq('id', q.inbox_id ?? '').single();
          const { data: secret } = await db.from('inbox_secrets').select('app_password').eq('inbox_id', q.inbox_id ?? '').single();
          if (!inbox || !secret) return Response.json({ error: 'inbox not found' }, { status: 404 });
          const { gmailRawChunk } = await import('@/lib/gmail-tidy.server');
          try { return Response.json(await gmailRawChunk(inbox.email, secret.app_password, inbox, String(q.thrid ?? ''), String(q.sender ?? ''), q.offset ?? 0, q.len ?? 4000000)); }
          catch (e) { return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 }); }
        }

        if (task === 'errscan') {
          const { errorScan, scanAdmin } = await import('@/lib/site-scan.server');
          return Response.json(await errorScan(scanAdmin, Math.min(55000, Number((p as { ms?: number }).ms ?? 50000)), 25, Number((p as { offset?: number }).offset ?? 0)));
        }

        if (task === 'gmail_inbound') {
          const q = p as { inbox_id?: string; days?: number };
          const { data: inbox } = await db.from('inboxes').select('*').eq('id', q.inbox_id ?? '').single();
          const { data: secret } = await db.from('inbox_secrets').select('app_password').eq('inbox_id', q.inbox_id ?? '').single();
          if (!inbox || !secret) return Response.json({ error: 'inbox not found' }, { status: 404 });
          const { gmailInbound } = await import('@/lib/gmail-tidy.server');
          try { return Response.json({ email: inbox.email, threads: await gmailInbound(inbox.email, secret.app_password, inbox, Math.min(10, q.days ?? 4)) }); }
          catch (e) { return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 }); }
        }

        if (task === 'import') {
          // Adds contacts to a list (made if missing). Skips addresses already in any list, already emailed, or suppressed.
          const q = p as { list_name?: string; contacts?: { email: string; company?: string; website?: string; custom_fields?: Record<string, string> }[] };
          const name = String(q.list_name ?? '').trim();
          if (!name || !q.contacts?.length) return Response.json({ error: 'list_name and contacts are required' }, { status: 400 });
          let { data: list } = await db.from('contact_lists').select('id').eq('user_id', OWNER).eq('name', name).maybeSingle();
          if (!list) list = (await db.from('contact_lists').insert({ user_id: OWNER, name }).select('id').single()).data;
          if (!list) return Response.json({ error: 'could not make the list' }, { status: 500 });
          const emails = [...new Set(q.contacts.map(c => c.email.trim().toLowerCase()).filter(e => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(e)))];
          const known = new Set<string>();
          for (let i = 0; i < emails.length; i += 200) {
            const chunk = emails.slice(i, i + 200);
            const [a, b, c] = await Promise.all([
              db.from('contacts').select('email').eq('user_id', OWNER).in('email', chunk),
              db.from('sent_emails').select('recipient').eq('user_id', OWNER).in('recipient', chunk),
              db.from('suppressions').select('value').eq('user_id', OWNER).in('value', chunk),
            ]);
            for (const r of a.data ?? []) known.add(String(r.email).toLowerCase());
            for (const r of b.data ?? []) known.add(String(r.recipient).toLowerCase());
            for (const r of c.data ?? []) known.add(String(r.value).toLowerCase());
          }
          const seen = new Set<string>();
          const rows = q.contacts.map(c => ({ ...c, email: c.email.trim().toLowerCase() })).filter(c => emails.includes(c.email) && !known.has(c.email) && !seen.has(c.email) && seen.add(c.email))
            .map(c => ({ user_id: OWNER, list_id: list!.id, email: c.email, company: c.company ?? '', website: c.website ?? '', custom_fields: c.custom_fields ?? {}, status: 'active' }));
          for (let i = 0; i < rows.length; i += 200) {
            const { error } = await db.from('contacts').insert(rows.slice(i, i + 200));
            if (error) return Response.json({ error: error.message, added: i }, { status: 500 });
          }
          return Response.json({ list_id: list.id, added: rows.length, skipped: q.contacts.length - rows.length });
        }

        if (task === 'reverse') {
          const { findSitesForEmail } = await import('@/lib/extractor.server');
          return Response.json(await findSitesForEmail(String((p as { email?: string }).email ?? '')));
        }

        if (task === 'inboxes') {
          return Response.json({ inboxes: inboxes.map(i => ({ email: i.email, active: i.active, status: i.status, paused_reason: i.paused_reason, paused_until: i.limit_paused_until, daily_limit: i.daily_limit })) });
        }

        const { extraTask } = await import('@/lib/ops-extra.server');
        const extra = await extraTask(task, p as Record<string, unknown>, db);
        if (extra) return extra;

        return Response.json({ error: `unknown task ${task}` }, { status: 400 });
      },
    },
  },
});
