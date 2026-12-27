import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { Inbox as InboxIcon, RefreshCw, Send, Search, ArrowLeft, Mail, Trash2 } from 'lucide-react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Shell } from '@/features/outreach/shell';
import { workspaceOptions, pageHead } from '@/features/outreach/data';
import { settingsOptions } from '@/features/outreach/growth-data';
import { useWorkspace, useAction, Heading, Empty, when } from '@/features/outreach/ui';
import { Followups } from '@/features/outreach/followups';
import { getMailbox, getReplyBoard, type ReplyItem, getConversation, replyConversation, syncMailboxNow, setHistoryLimit, cleanBouncesNow, setAutoClean, type MailThread, type MailSync, type MailKind } from '@/lib/mailbox.functions';

export const Route = createFileRoute('/_authenticated/mailbox')({
  head: () => pageHead('Mailbox'),
  loader: ({ context }) => context.queryClient.ensureQueryData(workspaceOptions()),
  component: Page,
});

const LIMITS = [500, 1000, 2000, 5000];
const KINDS: { kind: MailKind; label: string; count?: 'replies' | 'bounces' | 'delays' | 'auto' }[] = [
  { kind: 'all', label: 'All' }, { kind: 'replies', label: '💬 Real replies', count: 'replies' }, { kind: 'waiting', label: '⏳ No reply yet' },
  { kind: 'bounces', label: '⛔ Bounced', count: 'bounces' }, { kind: 'delays', label: '🕓 Delayed', count: 'delays' }, { kind: 'auto', label: '🤖 Auto-replies', count: 'auto' },
];
const css = `.mailbox-filters{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:14px}.mailbox-filters .search-input{max-width:260px}.mailbox-filters select.search-input{max-width:230px}.sync-strip{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px}.sync-strip span{font-size:10px;background:var(--muted);border-radius:6px;padding:7px 9px;color:var(--muted-foreground)}.sync-strip b{color:var(--foreground);font-weight:550}.mail-row-top{display:flex;justify-content:space-between;gap:8px;align-items:baseline}.mail-row-top small{flex-shrink:0;font-size:10px;color:var(--muted-foreground)}.mail-count{font-size:9px;background:var(--muted);border-radius:4px;padding:1px 5px;margin-left:5px;color:var(--muted-foreground)}.mail-back{display:none}.kind-chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px}.kind-chips button{font-size:11px;padding:6px 10px;border-radius:999px;border:1px solid var(--border);background:var(--card);color:var(--muted-foreground)}.kind-chips button.on{border-color:var(--primary);color:var(--primary);background:var(--primary-soft)}.mail-badge{display:inline-block;font-size:9px;border-radius:4px;padding:1px 6px;margin-left:6px;vertical-align:middle}.mail-badge.bounce{background:color-mix(in oklch,var(--destructive) 14%,transparent);color:var(--destructive)}.mail-badge.delay{background:var(--warning-soft);color:var(--warning)}.mail-badge.auto{background:var(--muted);color:var(--muted-foreground)}.mail-badge.reply{background:var(--success-soft);color:var(--success)}.bounce-note{font-size:11px;padding:10px 12px;border-radius:7px;margin-bottom:8px;background:color-mix(in oklch,var(--destructive) 10%,transparent);color:var(--destructive)}.bounce-note.delay{background:var(--warning-soft);color:var(--warning)}.board-head{display:flex;align-items:center;gap:8px;padding:12px 14px;font-size:13px;font-weight:600;border-bottom:1px solid var(--border);position:sticky;top:0;background:var(--card);z-index:1}.board-head.todo{color:var(--destructive)}.board-head.done{color:var(--success)}.board-head small{font-weight:400;color:var(--muted-foreground)}.reply-list button.todo-row{border-left:3px solid var(--destructive)}.reply-list button.done-row{opacity:.72}.mail-badge.new{background:color-mix(in oklch,var(--destructive) 14%,transparent);color:var(--destructive)}.mail-tabs{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:14px}.mail-tabs button{font-size:12px;padding:8px 14px;border-radius:7px;border:1px solid var(--border);background:var(--card);color:var(--muted-foreground)}.mail-tabs button.on{background:var(--primary);color:var(--primary-foreground);border-color:var(--primary)}@media(max-width:600px){.mailbox.has-selection .reply-list{display:none}.mailbox:not(.has-selection) .reply-thread{display:none}.mailbox .reply-list{max-height:none}.mail-back{display:inline-flex;margin-bottom:12px}}`;

function Page() {
  const data = useWorkspace();
  const { run, busy } = useAction();
  const queryClient = useQueryClient();
  const [inbox, setInbox] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [typed, setTyped] = useState('');
  const [unread, setUnread] = useState(false);
  const [selected, setSelected] = useState<MailThread | null>(null);
  const [view, setView] = useState<'replies' | 'mail' | 'followups'>('replies');
  const [kind, setKind] = useState<MailKind>('all');

  const list = useInfiniteQuery({
    queryKey: ['mailbox', inbox, search, unread, kind],
    queryFn: ({ pageParam }) => getMailbox({ data: { inbox_id: inbox, search, unread, offset: pageParam, kind } }),
    initialPageParam: 0,
    getNextPageParam: (last, all) => (last.threads.length === 50 ? all.length * 50 : undefined),
    refetchInterval: 60000,
  });
  const pages = list.data?.pages ?? [];
  const threads = pages.flatMap(p => p.threads);
  const sync = pages[0]?.sync ?? [];
  const historyLimit = pages[0]?.historyLimit ?? 1000;
  const autoClean = pages[0]?.autoClean ?? true;
  const [cleaning, setCleaning] = useState('');
  async function cleanBounces() {
    let removed = 0;
    for (let round = 0; round < 60; round++) {
      setCleaning(`Cleaning… ${removed} removed`);
      const r = await run(() => cleanBouncesNow());
      if (!r) break;
      removed += r.removed;
      if (!r.remaining || !r.removed) break;
    }
    setCleaning('');
    const { toast } = await import('sonner');
    toast.success(removed ? `${removed} bounce and delivery notices moved to Trash. Dead addresses are on your do-not-contact list, so they will never be emailed again.` : 'Nothing to clean.');
    refresh();
  }
  const counts = pages[0]?.counts ?? {};
  const inboxEmail = (id: string) => data.inboxes.find(i => i.id === id)?.email ?? '';
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['mailbox'] });

  return (
    <Shell title="Mailbox" unread={data.stats['unread'] ?? 0}>
      <style>{css}</style>
      <Heading eyebrow="ALL MAIL" title="Mailbox" text="Every conversation from all your connected inboxes — old and new, received and sent. New mail appears automatically."
        action={<button className="button secondary" disabled={busy} onClick={() => run(() => syncMailboxNow(), r => `Synced. ${r.log.join(' · ') || 'Nothing new.'}`).then(refresh)}><RefreshCw size={15} />{busy ? 'Syncing…' : 'Sync now'}</button>} />

      <SyncStatus sync={sync} inboxes={data.inboxes} limit={historyLimit} />

      <div className="mail-tabs">
        <button className={view === 'replies' ? 'on' : ''} onClick={() => setView('replies')}>📥 Buyer replies</button>
        <button className={view === 'mail' ? 'on' : ''} onClick={() => setView('mail')}>All mail</button>
        <button className={view === 'followups' ? 'on' : ''} onClick={() => setView('followups')}>🔥 Follow-ups</button>
      </div>

      {view === 'replies' ? <ReplyBoard inboxEmail={inboxEmail} /> : view === 'followups' ? <Followups inboxEmail={inboxEmail} onOpen={t => { setInbox(null); setSearch(''); setTyped(''); setUnread(false); setKind('all'); setSelected(t); setView('mail'); }} /> : <>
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

      <div className="mailbox-filters">
        <button className="button secondary" disabled={busy || !!cleaning} onClick={cleanBounces}><Trash2 size={15} />{cleaning || `Clean up bounces & delivery notices${(counts.bounces ?? 0) + (counts.delays ?? 0) ? ` (${(counts.bounces ?? 0) + (counts.delays ?? 0)})` : ''}`}</button>
        <label className="toggle"><input type="checkbox" checked={autoClean} onChange={e => run(() => setAutoClean({ data: { on: e.target.checked } }), e.target.checked ? 'Automatic clean-up on — new bounces go to Trash by themselves' : 'Automatic clean-up off').then(refresh)} />Clean up bounces automatically</label>
        <small style={{ color: 'var(--muted-foreground)' }}>Dead addresses are saved to do-not-contact first. Bounces and “delayed / not delivered” notices from Gmail go to Trash (deleted after 30 days). Real replies are never touched.</small>
      </div>

      <div className="kind-chips">
        {KINDS.map(k => <button key={k.kind} className={kind === k.kind ? 'on' : ''} onClick={() => { setKind(k.kind); setSelected(null); }}>{k.label}{k.count && counts[k.count] != null ? ` (${counts[k.count]})` : ''}</button>)}
      </div>

      <section className="panel">
        {list.isLoading ? <p className="pagination-note">Loading mail…</p>
          : list.error ? <p className="error-note" style={{ padding: 20 }}>{(list.error as Error).message}</p>
          : threads.length === 0 ? (
            <Empty icon={<InboxIcon size={24} />} title={search || unread || kind !== 'all' ? 'No matching conversations' : 'Your mail is on its way'}
              text={data.inboxes.length ? (search || unread || kind !== 'all' ? 'Try a different search or filter.' : 'The app is copying each inbox’s emails now, newest first. This page fills up over the next few minutes — or tap Sync now.') : 'Connect an inbox first on the Inboxes page.'} />
          ) : (
            <div className={`reply-layout mailbox ${selected ? 'has-selection' : ''}`}>
              <div className="reply-list">
                {threads.map(t => (
                  <button key={t.inbox_id + t.thread_key} className={selected?.thread_key === t.thread_key && selected.inbox_id === t.inbox_id ? 'selected' : ''} onClick={() => setSelected(t)}>
                    <div className="mail-row-top"><strong>{t.unread > 0 && '● '}{t.counterpart_name || t.counterpart || '(unknown)'}{t.messages > 1 && <span className="mail-count">{t.messages}</span>}{t.has_reply ? <span className="mail-badge reply">replied</span> : t.has_bounce ? <span className="mail-badge bounce">bounced</span> : null}{!t.has_reply && !t.has_bounce && t.bounced_email ? <span className="mail-badge delay">delayed</span> : null}{t.has_auto && !t.has_reply ? <span className="mail-badge auto">auto-reply</span> : null}</strong><small>{when(t.last_at)}</small></div>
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
  const [open, setOpen] = useState(false);
  if (!inboxes.length) return null;
  // One short line by default; the per-inbox details only when asked (they used to bury the buyer replies).
  const bad = inboxes.filter(i => sync.some(s => s.inbox_id === i.id && s.error));
  const busy = inboxes.filter(i => !bad.includes(i) && sync.filter(s => s.inbox_id === i.id).some(s => !s.done));
  if (!open) return (
    <div className="sync-strip">
      <span><b>{inboxes.length - bad.length} of {inboxes.length} inboxes up to date</b>{busy.length ? ` · ${busy.length} still loading older mail` : ''}{bad.length ? ` · ⚠ ${bad.length} need attention (${bad.map(i => i.email).join(', ')})` : ''}</span>
      <button className="text-link" onClick={() => setOpen(true)}>Show details</button>
    </div>
  );
  const folder = (s?: MailSync) => !s ? 'waiting' : s.error ? `⚠ ${s.error}` : `${s.stored.toLocaleString()}${s.done ? '' : ` of ${Math.min(limit, s.total ?? limit).toLocaleString()}`}${s.done ? ' ✓' : '…'}`;
  return (
    <div className="sync-strip">
      <button className="text-link" onClick={() => setOpen(false)}>Hide details</button>
      {inboxes.map(i => {
        const rows = sync.filter(s => s.inbox_id === i.id);
        return <span key={i.id}><b>{i.email}</b> · Inbox {folder(rows.find(r => r.folder === 'inbox'))} · Sent {folder(rows.find(r => r.folder === 'sent'))}</span>;
      })}
    </div>
  );
}

function ReplyBoard({ inboxEmail }: { inboxEmail: (id: string) => string }) {
  const queryClient = useQueryClient();
  const board = useQuery({ queryKey: ['reply-board'], queryFn: () => getReplyBoard(), refetchInterval: 60000 });
  const [selected, setSelected] = useState<ReplyItem | null>(null);
  const [justReplied, setJustReplied] = useState<Set<string>>(new Set());
  const [showDone, setShowDone] = useState(true);
  const [find, setFind] = useState('');
  const [only, setOnly] = useState<'all' | 'todo' | 'hot' | 'today'>('all');
  const key = (t: ReplyItem) => t.inbox_id + '|' + t.thread_key;
  const q = find.trim().toLowerCase();
  const all = (board.data?.items ?? []).map(t => (justReplied.has(key(t)) ? { ...t, replied: true } : t));
  const isHot = (t: ReplyItem) => t.ai_status === 'interested' || t.ai_status === 'question';
  const items = all.filter(t => (!q || `${t.counterpart_name} ${t.counterpart} ${t.subject} ${t.snippet}`.toLowerCase().includes(q))
    && (only === 'all' || (only === 'todo' && !t.replied) || (only === 'hot' && isHot(t)) || (only === 'today' && Date.now() - new Date(t.last_in).getTime() < 24 * 3600 * 1000)));
  const todo = items.filter(t => !t.replied);
  const done = items.filter(t => t.replied);
  const isNew = (t: ReplyItem) => Date.now() - new Date(t.last_in).getTime() < 24 * 3600 * 1000;
  const row = (t: ReplyItem, open: boolean) => (
    <button key={key(t)} className={`${open ? 'todo-row' : 'done-row'} ${selected && key(selected) === key(t) ? 'selected' : ''}`} onClick={() => setSelected(t)}>
      <div className="mail-row-top"><strong>{t.unread > 0 && '● '}{t.counterpart_name || t.counterpart}{t.messages > 1 && <span className="mail-count">{t.messages}</span>}{open && isNew(t) && <span className="mail-badge new">NEW</span>}{isHot(t) && <span className="mail-badge reply">🔥 interested</span>}{!open && <span className="mail-badge reply">you replied</span>}</strong><small>{when(t.last_in)}</small></div>
      <p style={{ fontWeight: open ? 600 : 400 }}>{t.subject || '(no subject)'}</p>
      <p className="variable-help" style={{ margin: '4px 0 0' }}>{t.snippet}</p>
      <small className="variable-help">{t.counterpart} · in {inboxEmail(t.inbox_id)}</small>
    </button>
  );
  const chip = (k: typeof only, label: string, n: number) => <button className={only === k ? 'on' : ''} onClick={() => setOnly(k)}>{label} ({n})</button>;
  return (
    <>
    <div className="mailbox-filters">
      <input className="search-input" value={find} onChange={e => setFind(e.target.value)} placeholder="Search buyer, store, email or subject…" />
      <div className="kind-chips" style={{ margin: 0 }}>
        {chip('all', 'All buyers', all.length)}
        {chip('todo', '🔴 Needs reply', all.filter(t => !t.replied).length)}
        {chip('hot', '🔥 Interested', all.filter(isHot).length)}
        {chip('today', '🆕 Last 24h', all.filter(t => Date.now() - new Date(t.last_in).getTime() < 24 * 3600 * 1000).length)}
      </div>
    </div>
    <section className="panel">
      {board.isLoading ? <p className="pagination-note">Loading replies…</p>
        : board.error ? <p className="error-note" style={{ padding: 20 }}>{(board.error as Error).message}</p>
        : !items.length ? <Empty icon={<InboxIcon size={24} />} title={all.length ? 'No matching buyers' : 'No buyer replies yet'} text={all.length ? 'Try a different search or filter.' : 'When a store owner answers one of your emails, it shows up here at the top.'} />
        : (
          <div className={`reply-layout mailbox ${selected ? 'has-selection' : ''}`}>
            <div className="reply-list">
              <div className="board-head todo">🔴 Needs your reply ({todo.length}) <small>newest first</small></div>
              {todo.length ? todo.map(t => row(t, true)) : <p className="variable-help" style={{ padding: 14 }}>🎉 You’ve answered everyone.</p>}
              <div className="board-head done" style={{ cursor: 'pointer' }} onClick={() => setShowDone(v => !v)}>✅ Already replied ({done.length}) <small>{showDone ? 'tap to hide' : 'tap to show'}</small></div>
              {showDone && done.slice(0, 300).map(t => row(t, false))}
            </div>
            {selected
              ? <Conversation key={key(selected)} thread={selected} inboxEmail={inboxEmail(selected.inbox_id)} onBack={() => setSelected(null)}
                  onChange={() => { queryClient.invalidateQueries({ queryKey: ['mailbox'] }); }}
                  onSent={() => { setJustReplied(s => new Set(s).add(key(selected))); setTimeout(() => queryClient.invalidateQueries({ queryKey: ['reply-board'] }), 1500); }} />
              : <div className="reply-thread"><Empty icon={<Mail size={24} />} title="Pick a buyer" text="Red = still waiting for your answer. Once you reply, it moves down to “Already replied”." /></div>}
          </div>
        )}
    </section>
    </>
  );
}

type Msg = Awaited<ReturnType<typeof getConversation>>[number];

function Conversation({ thread, inboxEmail, onBack, onChange, onSent }: { thread: MailThread; inboxEmail: string; onBack: () => void; onChange: () => void; onSent?: () => void }) {
  const { run, busy } = useAction();
  const [messages, setMessages] = useState<Msg[] | null>(null);
  const [failed, setFailed] = useState('');
  const [body, setBody] = useState('');
  const templates = useQuery(settingsOptions()).data?.templates ?? [];
  const load = () => getConversation({ data: { inbox_id: thread.inbox_id, thread_key: thread.thread_key } }).then(m => { setMessages(m); if (thread.unread) onChange(); }).catch(e => setFailed(e instanceof Error ? e.message : 'Could not open this conversation.'));
  useEffect(() => { load(); }, []);
  const last = messages?.at(-1);
  const rev = [...(messages ?? [])].reverse();
  const to = rev.find(m => m.folder === 'inbox' && m.kind === 'mail')?.from_email || rev.find(m => m.folder === 'sent')?.to_emails.split(',')[0]?.trim() || thread.counterpart;

  return (
    <div className="reply-thread">
      <button className="button secondary mail-back" onClick={onBack}><ArrowLeft size={14} />All conversations</button>
      <h2>{messages?.[0]?.subject || thread.subject || '(no subject)'}</h2>
      <p className="variable-help">In {inboxEmail}</p>
      {failed && <p className="error-note">{failed}</p>}
      {!messages && !failed && <p className="variable-help">Loading conversation…</p>}
      {messages?.map(m => (
        <div className="thread-message" key={m.id} style={m.folder === 'sent' ? { background: 'var(--muted)' } : m.kind === 'bounce' || m.kind === 'delay' || m.kind === 'auto' ? { opacity: 0.85 } : undefined}>
          {m.kind === 'bounce' && <div className="bounce-note">⛔ Bounce — your email to <b>{m.bounced_email ?? 'this address'}</b> was not delivered. The address is marked bounced so campaigns skip it.</div>}
          {m.kind === 'delay' && <div className="bounce-note delay">🕓 Delayed — Gmail is still trying to deliver to <b>{m.bounced_email ?? 'this address'}</b>. It may still arrive; no action needed yet.</div>}
          {m.kind === 'auto' && <div className="bounce-note delay">🤖 Automatic reply (out of office or similar), not a real answer.</div>}
          <strong>{m.folder === 'sent' ? 'You' : (m.from_name ? `${m.from_name} <${m.from_email}>` : m.from_email)}{m.folder === 'sent' && m.to_emails ? ` → ${m.to_emails}` : ''} · {when(m.sent_at)}</strong>
          {m.body || '(no text — this email may only contain images or attachments)'}
        </div>
      ))}
      {last && (
        <form onSubmit={async e => { e.preventDefault(); const ok = await run(() => replyConversation({ data: { inbox_id: thread.inbox_id, thread_key: thread.thread_key, body } }), 'Reply sent'); if (ok) { setBody(''); load(); onChange(); onSent?.(); } }}>
          {templates.length > 0 && <select className="search-input" style={{ maxWidth: 220, marginBottom: 8 }} value="" onChange={e => { const t = templates.find(x => x.id === e.target.value); if (t) setBody(b => (b ? `${b}\n\n` : '') + t.body); }}><option value="">Insert template…</option>{templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}
          <label className="form-field">Reply to {to}<textarea required rows={6} value={body} onChange={e => setBody(e.target.value)} placeholder="Write your reply…" /></label>
          <button className="button primary" disabled={busy || !body.trim()}><Send size={14} />{busy ? 'Sending…' : 'Send reply'}</button>
        </form>
      )}
    </div>
  );
}
