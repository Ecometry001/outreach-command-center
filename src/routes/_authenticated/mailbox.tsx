import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { Inbox as InboxIcon, RefreshCw, Send, Search, ArrowLeft, Mail } from 'lucide-react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Shell } from '@/features/outreach/shell';
import { workspaceOptions, pageHead } from '@/features/outreach/data';
import { settingsOptions } from '@/features/outreach/growth-data';
import { useWorkspace, useAction, Heading, Empty, when } from '@/features/outreach/ui';
import { Followups } from '@/features/outreach/followups';
import { getMailbox, getConversation, replyConversation, syncMailboxNow, setHistoryLimit, type MailThread, type MailSync } from '@/lib/mailbox.functions';

export const Route = createFileRoute('/_authenticated/mailbox')({
  head: () => pageHead('Mailbox'),
  loader: ({ context }) => context.queryClient.ensureQueryData(workspaceOptions()),
  component: Page,
});

const LIMITS = [500, 1000, 2000, 5000];
const css = `.mailbox-filters{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:14px}.mailbox-filters .search-input{max-width:260px}.mailbox-filters select.search-input{max-width:230px}.sync-strip{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px}.sync-strip span{font-size:10px;background:var(--muted);border-radius:6px;padding:7px 9px;color:var(--muted-foreground)}.sync-strip b{color:var(--foreground);font-weight:550}.mail-row-top{display:flex;justify-content:space-between;gap:8px;align-items:baseline}.mail-row-top small{flex-shrink:0;font-size:10px;color:var(--muted-foreground)}.mail-count{font-size:9px;background:var(--muted);border-radius:4px;padding:1px 5px;margin-left:5px;color:var(--muted-foreground)}.mail-back{display:none}.mail-tabs{display:flex;gap:6px;margin-bottom:14px}.mail-tabs button{font-size:12px;padding:8px 14px;border-radius:7px;border:1px solid var(--border);background:var(--card);color:var(--muted-foreground)}.mail-tabs button.on{background:var(--primary);color:var(--primary-foreground);border-color:var(--primary)}@media(max-width:600px){.mailbox.has-selection .reply-list{display:none}.mailbox:not(.has-selection) .reply-thread{display:none}.mailbox .reply-list{max-height:none}.mail-back{display:inline-flex;margin-bottom:12px}}`;

function Page() {
  const data = useWorkspace();
  const { run, busy } = useAction();
  const queryClient = useQueryClient();
  const [inbox, setInbox] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [typed, setTyped] = useState('');
  const [unread, setUnread] = useState(false);
  const [selected, setSelected] = useState<MailThread | null>(null);
  const [view, setView] = useState<'mail' | 'followups'>('mail');

  const list = useInfiniteQuery({
    queryKey: ['mailbox', inbox, search, unread],
    queryFn: ({ pageParam }) => getMailbox({ data: { inbox_id: inbox, search, unread, offset: pageParam } }),
    initialPageParam: 0,
    getNextPageParam: (last, all) => (last.threads.length === 50 ? all.length * 50 : undefined),
    refetchInterval: 60000,
  });
  const pages = list.data?.pages ?? [];
  const threads = pages.flatMap(p => p.threads);
  const sync = pages[0]?.sync ?? [];
  const historyLimit = pages[0]?.historyLimit ?? 1000;
  const inboxEmail = (id: string) => data.inboxes.find(i => i.id === id)?.email ?? '';
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['mailbox'] });

  return (
    <Shell title="Mailbox" unread={data.stats['unread'] ?? 0}>
      <style>{css}</style>
      <Heading eyebrow="ALL MAIL" title="Mailbox" text="Every conversation from all your connected inboxes — old and new, received and sent. New mail appears automatically."
        action={<button className="button secondary" disabled={busy} onClick={() => run(() => syncMailboxNow(), r => `Synced. ${r.log.join(' · ') || 'Nothing new.'}`).then(refresh)}><RefreshCw size={15} />{busy ? 'Syncing…' : 'Sync now'}</button>} />

      <SyncStatus sync={sync} inboxes={data.inboxes} limit={historyLimit} />

      <div className="mail-tabs">
        <button className={view === 'mail' ? 'on' : ''} onClick={() => setView('mail')}>All mail</button>
        <button className={view === 'followups' ? 'on' : ''} onClick={() => setView('followups')}>🔥 Follow-ups</button>
      </div>

      {view === 'followups' ? <Followups inboxEmail={inboxEmail} onOpen={t => { setInbox(null); setSearch(''); setTyped(''); setUnread(false); setSelected(t); setView('mail'); }} /> : <>
      <div className="mailbox-filters">
        <select className="search-input" value={inbox ?? ''} onChange={e => { setInbox(e.target.value || null); setSelected(null); }}>
          <option value="">All inboxes</option>
          {data.inboxes.map(i => <option key={i.id} value={i.id}>{i.email}</option>)}
        </select>
        <form onSubmit={e => { e.preventDefault(); setSearch(typed.trim()); setSelected(null); }} style={{ display: 'flex', gap: 6 }}>
          <input className="search-input" value={typed} onChange={e => setTyped(e.target.value)} placeholder="Search name, email, subject…" />
          <button className="icon-button" aria-label="Search"><Search size={15} /></button>
        </form>
        <label className="toggle"><input type="checkbox" checked={unread} onChange={e => { setUnread(e.target.checked); setSelected(null); }} />Unread only</label>
        <label className="toggle" style={{ marginLeft: 'auto' }}>History per folder
          <select className="search-input" style={{ width: 'auto', minHeight: 32, padding: '4px 8px' }} value={historyLimit} onChange={e => run(() => setHistoryLimit({ data: { limit: Number(e.target.value) } }), 'Saved — older mail will keep loading in the background').then(refresh)}>
            {[...new Set([...LIMITS, historyLimit])].sort((a, b) => a - b).map(n => <option key={n} value={n}>{n.toLocaleString()} emails</option>)}
          </select>
        </label>
      </div>

      <section className="panel">
        {list.isLoading ? <p className="pagination-note">Loading mail…</p>
          : list.error ? <p className="error-note" style={{ padding: 20 }}>{(list.error as Error).message}</p>
          : threads.length === 0 ? (
            <Empty icon={<InboxIcon size={24} />} title={search || unread ? 'No matching conversations' : 'Your mail is on its way'}
              text={data.inboxes.length ? (search || unread ? 'Try a different search or filter.' : 'The app is copying each inbox’s emails now, newest first. This page fills up over the next few minutes — or tap Sync now.') : 'Connect an inbox first on the Inboxes page.'} />
          ) : (
            <div className={`reply-layout mailbox ${selected ? 'has-selection' : ''}`}>
              <div className="reply-list">
                {threads.map(t => (
                  <button key={t.inbox_id + t.thread_key} className={selected?.thread_key === t.thread_key && selected.inbox_id === t.inbox_id ? 'selected' : ''} onClick={() => setSelected(t)}>
                    <div className="mail-row-top"><strong>{t.unread > 0 && '● '}{t.counterpart_name || t.counterpart || '(unknown)'}{t.messages > 1 && <span className="mail-count">{t.messages}</span>}</strong><small>{when(t.last_at)}</small></div>
                    <p style={{ fontWeight: t.unread > 0 ? 600 : 400 }}>{t.subject || '(no subject)'}</p>
                    <p className="variable-help" style={{ margin: '4px 0 0' }}>{t.snippet}</p>
                    {!inbox && data.inboxes.length > 1 && <small className="variable-help">{inboxEmail(t.inbox_id)}</small>}
                  </button>
                ))}
                {list.hasNextPage && <button onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage} style={{ textAlign: 'center' }}>{list.isFetchingNextPage ? 'Loading…' : 'Load more'}</button>}
              </div>
              {selected
                ? <Conversation key={selected.inbox_id + selected.thread_key} thread={selected} inboxEmail={inboxEmail(selected.inbox_id)} onBack={() => setSelected(null)} onChange={refresh} />
                : <div className="reply-thread"><Empty icon={<Mail size={24} />} title="Pick a conversation" text="Open any conversation to read it and reply." /></div>}
            </div>
          )}
      </section>
      </>}
    </Shell>
  );
}

function SyncStatus({ sync, inboxes, limit }: { sync: MailSync[]; inboxes: { id: string; email: string }[]; limit: number }) {
  if (!inboxes.length) return null;
  const folder = (s?: MailSync) => !s ? 'waiting' : s.error ? `⚠ ${s.error}` : `${s.stored.toLocaleString()}${s.done ? '' : ` of ${Math.min(limit, s.total ?? limit).toLocaleString()}`}${s.done ? ' ✓' : '…'}`;
  return (
    <div className="sync-strip">
      {inboxes.map(i => {
        const rows = sync.filter(s => s.inbox_id === i.id);
        return <span key={i.id}><b>{i.email}</b> · Inbox {folder(rows.find(r => r.folder === 'inbox'))} · Sent {folder(rows.find(r => r.folder === 'sent'))}</span>;
      })}
    </div>
  );
}

type Msg = Awaited<ReturnType<typeof getConversation>>[number];

function Conversation({ thread, inboxEmail, onBack, onChange }: { thread: MailThread; inboxEmail: string; onBack: () => void; onChange: () => void }) {
  const { run, busy } = useAction();
  const [messages, setMessages] = useState<Msg[] | null>(null);
  const [failed, setFailed] = useState('');
  const [body, setBody] = useState('');
  const templates = useQuery(settingsOptions()).data?.templates ?? [];
  const load = () => getConversation({ data: { inbox_id: thread.inbox_id, thread_key: thread.thread_key } }).then(m => { setMessages(m); if (thread.unread) onChange(); }).catch(e => setFailed(e instanceof Error ? e.message : 'Could not open this conversation.'));
  useEffect(() => { load(); }, []);
  const last = messages?.at(-1);
  const to = [...(messages ?? [])].reverse().find(m => m.folder === 'inbox')?.from_email || thread.counterpart;

  return (
    <div className="reply-thread">
      <button className="button secondary mail-back" onClick={onBack}><ArrowLeft size={14} />All conversations</button>
      <h2>{messages?.[0]?.subject || thread.subject || '(no subject)'}</h2>
      <p className="variable-help">In {inboxEmail}</p>
      {failed && <p className="error-note">{failed}</p>}
      {!messages && !failed && <p className="variable-help">Loading conversation…</p>}
      {messages?.map(m => (
        <div className="thread-message" key={m.id} style={m.folder === 'sent' ? { background: 'var(--muted)' } : undefined}>
          <strong>{m.folder === 'sent' ? 'You' : (m.from_name ? `${m.from_name} <${m.from_email}>` : m.from_email)}{m.folder === 'sent' && m.to_emails ? ` → ${m.to_emails}` : ''} · {when(m.sent_at)}</strong>
          {m.body || '(no text — this email may only contain images or attachments)'}
        </div>
      ))}
      {last && (
        <form onSubmit={async e => { e.preventDefault(); const ok = await run(() => replyConversation({ data: { inbox_id: thread.inbox_id, thread_key: thread.thread_key, body } }), 'Reply sent'); if (ok) { setBody(''); load(); onChange(); } }}>
          {templates.length > 0 && <select className="search-input" style={{ maxWidth: 220, marginBottom: 8 }} value="" onChange={e => { const t = templates.find(x => x.id === e.target.value); if (t) setBody(b => (b ? `${b}\n\n` : '') + t.body); }}><option value="">Insert template…</option>{templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}
          <label className="form-field">Reply to {to}<textarea required rows={6} value={body} onChange={e => setBody(e.target.value)} placeholder="Write your reply…" /></label>
          <button className="button primary" disabled={busy || !body.trim()}><Send size={14} />{busy ? 'Sending…' : 'Send reply'}</button>
        </form>
      )}
    </div>
  );
}
