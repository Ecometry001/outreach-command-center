import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { MessagesSquare, Send, RefreshCw } from 'lucide-react';
import { Shell } from '@/features/outreach/shell';
import { workspaceOptions, pageHead } from '@/features/outreach/data';
import { useWorkspace, useAction, Heading, Empty, when } from '@/features/outreach/ui';
import { getThread, replyToEmail, updateRecord, runEngineNow } from '@/lib/outreach.functions';

export const Route = createFileRoute('/_authenticated/replies')({
  head: () => pageHead('Replies'),
  loader: ({ context }) => context.queryClient.ensureQueryData(workspaceOptions()),
  component: Page,
});

const LABELS = ['interested', 'not interested', 'follow up later'] as const;
type Thread = Awaited<ReturnType<typeof getThread>>;

function Page() {
  const data = useWorkspace();
  const { run, busy } = useAction();
  const [filter, setFilter] = useState<'all' | 'unread' | (typeof LABELS)[number]>('all');
  const [selected, setSelected] = useState<string | null>(null);
  const replies = data.replies.filter(r => filter === 'all' || (filter === 'unread' ? r.unread : r.label === filter));
  const inboxEmail = (id: string) => data.inboxes.find(i => i.id === id)?.email ?? '';

  return (
    <Shell title="Replies" unread={data.stats['unread'] ?? 0}>
      <Heading eyebrow="CONVERSATIONS" title="Replies from all inboxes" text="Only real replies land here. Auto-replies and bounces are filtered out, and follow-ups stop automatically."
        action={<button className="button secondary" disabled={busy} onClick={() => run(() => runEngineNow(), r => `Checked inboxes. ${r.replies.join(' · ') || 'Nothing new.'}`)}><RefreshCw size={15} />{busy ? 'Checking…' : 'Check now'}</button>} />
      <div className="check-group">{(['all', 'unread', ...LABELS] as const).map(f => <label key={f}><input type="radio" name="filter" checked={filter === f} onChange={() => setFilter(f)} />{f}</label>)}</div>
      <section className="panel">
        {replies.length === 0 ? <Empty icon={<MessagesSquare size={24} />} title="No replies yet" text="When someone answers one of your campaign emails, it shows up here." /> : (
          <div className="reply-layout">
            <div className="reply-list">{replies.map(r => (
              <button key={r.id} className={selected === r.id ? 'selected' : ''} onClick={() => setSelected(r.id)}>
                <strong>{r.unread && '● '}{r.from_email}</strong>
                <p>{r.subject}</p>
                <p>{r.body.slice(0, 90)}</p>
                <small className="variable-help">{when(r.received_at)} · to {inboxEmail(r.inbox_id)}{r.label ? ` · ${r.label}` : ''}</small>
              </button>))}
            </div>
            {selected ? <ThreadView key={selected} id={selected} /> : <div className="reply-thread"><Empty icon={<MessagesSquare size={24} />} title="Pick a conversation" text="Open a reply to read the whole thread and answer it." /></div>}
          </div>
        )}
      </section>
    </Shell>
  );
}

function ThreadView({ id }: { id: string }) {
  const { run, busy } = useAction();
  const [thread, setThread] = useState<Thread | null>(null);
  const [body, setBody] = useState('');
  const load = () => getThread({ data: { id } }).then(setThread).catch(() => setThread(null));
  useEffect(() => { load(); }, [id]);
  if (!thread) return <div className="reply-thread"><p className="variable-help">Loading conversation…</p></div>;
  const r = thread.reply;
  return (
    <div className="reply-thread">
      <h2>{r.subject || '(no subject)'}</h2>
      <div className="check-group">{LABELS.map(l => <label key={l}><input type="radio" name="label" checked={r.label === l} onChange={() => run(() => updateRecord({ data: { kind: 'reply', id: r.id, label: l, unread: false } }), `Marked ${l}`).then(load)} />{l}</label>)}</div>
      {thread.items.map(m => <div className="thread-message" key={m.id} style={m.mine ? { background: 'var(--muted)' } : undefined}><strong>{m.mine ? 'You' : r.from_email} · {when(m.at)}</strong>{m.body}</div>)}
      <form onSubmit={async e => { e.preventDefault(); const ok = await run(() => replyToEmail({ data: { id: r.id, body } }), 'Reply sent'); if (ok) { setBody(''); load(); } }}>
        <label className="form-field">Your reply<textarea required rows={6} value={body} onChange={e => setBody(e.target.value)} placeholder={`Reply to ${r.from_email}…`} /></label>
        <button className="button primary" disabled={busy || !body.trim()}><Send size={14} />{busy ? 'Sending…' : 'Send reply'}</button>
      </form>
    </div>
  );
}
