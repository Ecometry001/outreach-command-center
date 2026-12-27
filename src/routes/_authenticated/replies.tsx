import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { MessagesSquare, Send, RefreshCw, Sparkles } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { aiDraftReply } from '@/lib/growth.functions';
import { settingsOptions } from '@/features/outreach/growth-data';
import { Shell } from '@/features/outreach/shell';
import { workspaceOptions, pageHead } from '@/features/outreach/data';
import { useWorkspace, useAction, Heading, Empty, when } from '@/features/outreach/ui';
import { getThread, replyToEmail, updateRecord } from '@/lib/outreach.functions';
import { getReplyBoard, syncMailboxNow } from '@/lib/mailbox.functions';

export const Route = createFileRoute('/_authenticated/replies')({
  head: () => pageHead('Replies'),
  loader: ({ context }) => context.queryClient.ensureQueryData(workspaceOptions()),
  component: Page,
});

const NOISE = /(out of (the )?office|currently out of|office will be closed|holiday (break|hours|closure)|we.ve received your|we have received your|has been received|ticket|request #|auto-?reply|automatic reply|automated response|how would you rate|line of credit|financing for|loan offer)/i;
const LABELS = ['interested', 'not interested', 'follow up later'] as const;
const AI: Record<string, string> = { interested: '🔥 Interested', question: '❓ Question', not_interested: '👎 Not interested', unsubscribe: '🚫 Unsubscribe', out_of_office: '🏖 Out of office', wrong_person: '↪ Wrong person', other: '• Other' };
type R = { ai_category?: string | null; ai_summary?: string | null };
type Thread = Awaited<ReturnType<typeof getThread>>;

function Page() {
  const data = useWorkspace();
  const { run, busy } = useAction();
  const [filter, setFilter] = useState<string>('all');
  const [selected, setSelected] = useState<string | null>(null);
  const board = useQuery({ queryKey: ['reply-board'], queryFn: () => getReplyBoard(), refetchInterval: 60000 });
  const lastOut = new Map<string, number>();
  for (const t of board.data?.items ?? []) { const k = t.inbox_id + '|' + t.counterpart.toLowerCase(); const v = t.last_out ? new Date(t.last_out).getTime() : 0; if (v > (lastOut.get(k) ?? 0)) lastOut.set(k, v); }
  const answered = (r: { inbox_id: string; from_email: string; received_at: string }) => (lastOut.get(r.inbox_id + '|' + r.from_email.toLowerCase()) ?? 0) > new Date(r.received_at).getTime();
  // Out-of-office notes, ticket confirmations, sales pitches and the app's own alert emails are not buyer replies.
  const noise = (r: { from_email: string; subject: string; body: string; ai_category?: string | null }) => r.ai_category === 'out_of_office' || /^(New reply|\d+ new replies|Campaign (live|finished)|Test alert)/i.test(r.subject) || /\(alert\)$/.test(r.body.trim()) || NOISE.test(`${r.subject} ${r.body.slice(0, 400)}`);
  const replies = data.replies.filter(r => (filter === 'ai:out_of_office' || !noise(r as never)) && (filter === 'all' || (filter === 'unread' ? r.unread : filter.startsWith('ai:') ? (r as R).ai_category === filter.slice(3) : r.label === filter))).sort((a, b) => (Number(answered(a)) - Number(answered(b))) || (new Date(b.received_at).getTime() - new Date(a.received_at).getTime()));
  const firstDone = replies.findIndex(answered);
  const inboxEmail = (id: string) => data.inboxes.find(i => i.id === id)?.email ?? '';

  return (
    <Shell title="Replies" unread={data.stats['unread'] ?? 0}>
      <Heading eyebrow="CONVERSATIONS" title="Replies from all inboxes" text="Only real replies land here. Auto-replies and bounces are filtered out, and follow-ups stop automatically."
        action={<button className="button secondary" disabled={busy} onClick={() => run(() => syncMailboxNow(), r => `Checked all inboxes. ${r.log.slice(0, 6).join(' · ') || 'Nothing new.'}`).then(() => board.refetch())}><RefreshCw size={15} />{busy ? 'Checking…' : 'Check now'}</button>} />
      <div className="check-group">{['all', 'unread', 'ai:interested', 'ai:question', 'ai:not_interested', 'ai:out_of_office', ...LABELS.slice(2)].map(f => <label key={f}><input type="radio" name="filter" checked={filter === f} onChange={() => setFilter(f)} />{f.startsWith('ai:') ? AI[f.slice(3)] : f}</label>)}</div>
      <section className="panel">
        {replies.length === 0 ? <Empty icon={<MessagesSquare size={24} />} title="No replies yet" text="When someone answers one of your campaign emails, it shows up here." /> : (
          <div className="reply-layout">
            <div className="reply-list">{replies.map((r, i) => (<div key={r.id}>
              {i === 0 && firstDone !== 0 && <p style={{ padding: '10px 14px', fontWeight: 600, color: 'var(--destructive)' }}>🔴 Needs your reply</p>}
              {i === firstDone && <p style={{ padding: '10px 14px', fontWeight: 600, color: 'var(--success)' }}>✅ Already replied</p>}
              <button className={selected === r.id ? 'selected' : ''} onClick={() => setSelected(r.id)}>
                <strong>{r.unread && '● '}{r.from_email}</strong>
                {(r as R).ai_category && <span className="subtle-chip">{AI[(r as R).ai_category!] ?? (r as R).ai_category}</span>}
                <p>{r.subject}</p>
                <p>{(r as R).ai_summary || r.body.slice(0, 90)}</p>
                <small className="variable-help">{when(r.received_at)} · to {inboxEmail(r.inbox_id)}{r.label ? ` · ${r.label}` : ''}{answered(r) ? ' · ✅ you replied' : ''}</small>
              </button></div>))}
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
  const templates = useQuery(settingsOptions()).data?.templates ?? [];
  const [drafting, setDrafting] = useState(false);
  const load = () => getThread({ data: { id } }).then(setThread).catch(() => setThread(null));
  useEffect(() => { load(); }, [id]);
  if (!thread) return <div className="reply-thread"><p className="variable-help">Loading conversation…</p></div>;
  const r = thread.reply;
  return (
    <div className="reply-thread">
      <h2>{r.subject || '(no subject)'}</h2>
      {(r as R).ai_category && <p className="variable-help"><b>{AI[(r as R).ai_category!]}</b>{(r as R).ai_summary ? ` — ${(r as R).ai_summary}` : ''}</p>}
      <div className="check-group">{LABELS.map(l => <label key={l}><input type="radio" name="label" checked={r.label === l} onChange={() => run(() => updateRecord({ data: { kind: 'reply', id: r.id, label: l, unread: false } }), `Marked ${l}`).then(load)} />{l}</label>)}</div>
      {thread.items.map(m => <div className="thread-message" key={m.id} style={m.mine ? { background: 'var(--muted)' } : undefined}><strong>{m.mine ? 'You' : r.from_email} · {when(m.at)}</strong>{m.body}</div>)}
      <form onSubmit={async e => { e.preventDefault(); const ok = await run(() => replyToEmail({ data: { id: r.id, body } }), 'Reply sent'); if (ok) { setBody(''); load(); } }}>
        <div className="toolbar" style={{ justifyContent: 'flex-start', marginBottom: 8 }}>
          <button type="button" className="button secondary" disabled={drafting} onClick={async () => { setDrafting(true); const d = await run(() => aiDraftReply({ data: { id: r.id } })); if (d) setBody(d.draft); setDrafting(false); }}><Sparkles size={14} />{drafting ? 'Writing…' : 'AI draft'}</button>
          {templates.length > 0 && <select className="search-input" style={{ maxWidth: 220 }} value="" onChange={e => { const t = templates.find(x => x.id === e.target.value); if (t) setBody(b => (b ? `${b}\n\n` : '') + t.body); }}><option value="">Insert template…</option>{templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}
        </div>
        <label className="form-field">Your reply<textarea required rows={6} value={body} onChange={e => setBody(e.target.value)} placeholder={`Reply to ${r.from_email}…`} /></label>
        <button className="button primary" disabled={busy || !body.trim()}><Send size={14} />{busy ? 'Sending…' : 'Send reply'}</button>
      </form>
    </div>
  );
}
