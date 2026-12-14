import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { Mail, Plus, Pencil, Trash2, PlugZap, KeyRound } from 'lucide-react';
import { Shell } from '@/features/outreach/shell';
import { workspaceOptions, pageHead } from '@/features/outreach/data';
import { useWorkspace, useAction, Modal, Heading, Empty, when } from '@/features/outreach/ui';
import { saveInbox, testInbox, updateRecord, deleteRecord, type Workspace } from '@/lib/outreach.functions';

export const Route = createFileRoute('/_authenticated/inboxes')({
  head: () => pageHead('Inboxes'),
  loader: ({ context }) => context.queryClient.ensureQueryData(workspaceOptions()),
  component: Page,
});

type Inbox = Workspace['inboxes'][number];

function Page() {
  const data = useWorkspace();
  const { run, busy } = useAction();
  const [editing, setEditing] = useState<Inbox | 'new' | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const sentToday = (id: string) => data.sent.filter(s => s.inbox_id === id && new Date(s.sent_at).toDateString() === new Date().toDateString()).length;

  async function test(id: string) {
    setTesting(id);
    await run(() => testInbox({ data: { id } }), r => r.message);
    setTesting(null);
  }

  return (
    <Shell title="Inboxes" unread={data.stats['unread'] ?? 0}>
      <Heading eyebrow="SENDING ACCOUNTS" title="Your Gmail inboxes" text="Add as many Gmail accounts as you like. Campaigns rotate between them." action={<button className="button primary" onClick={() => setEditing('new')}><Plus size={17} />Add inbox</button>} />
      <HelpBox />
      {data.inboxes.length === 0 ? (
        <section className="panel"><Empty icon={<Mail size={24} />} title="No inboxes yet" text="Connect your first Gmail account with an App Password to start sending." action={<button className="button primary" onClick={() => setEditing('new')}><Plus size={15} />Add inbox</button>} /></section>
      ) : (
        <div className="record-grid">
          {data.inboxes.map(inbox => (
            <section className="panel record-card" key={inbox.id}>
              <div className="record-card-header">
                <span className="gmail-letter">{inbox.email[0]?.toUpperCase()}</span>
                <div><h3>{inbox.sender_name}</h3><p>{inbox.email}</p></div>
                <span className={`status ${inbox.status}`}>{inbox.status === 'connected' ? 'Connected' : inbox.status === 'error' ? 'Error' : 'Not tested'}</span>
              </div>
              {inbox.error_message && <p className="error-note">{inbox.error_message}</p>}
              <div className="record-card-body"><span>Sent today</span><strong>{sentToday(inbox.id)} / {inbox.daily_limit}</strong></div>
              <div className="progress-track"><i style={{ width: `${Math.min(100, (sentToday(inbox.id) / inbox.daily_limit) * 100)}%` }} /></div>
              <p className="variable-help">Last reply check: {when(inbox.last_checked_at)}</p>
              <div className="record-actions">
                <label className="toggle"><input type="checkbox" checked={inbox.active} onChange={e => run(() => updateRecord({ data: { kind: 'inbox', id: inbox.id, active: e.target.checked } }))} />Active</label>
                <button className="button secondary" disabled={testing === inbox.id} onClick={() => test(inbox.id)}><PlugZap size={14} />{testing === inbox.id ? 'Testing…' : 'Test'}</button>
                <button className="icon-button" aria-label="Edit" onClick={() => setEditing(inbox)}><Pencil size={15} /></button>
                <button className="icon-button" aria-label="Delete" disabled={busy} onClick={() => { if (confirm(`Remove ${inbox.email}?`)) run(() => deleteRecord({ data: { table: 'inboxes', id: inbox.id } }), 'Inbox removed'); }}><Trash2 size={15} /></button>
              </div>
            </section>
          ))}
        </div>
      )}
      {editing && <InboxForm inbox={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={test} />}
    </Shell>
  );
}

function HelpBox() {
  return (
    <div className="help-box"><KeyRound size={20} />
      <div>
        <h3>How to get a Gmail App Password</h3>
        <ol>
          <li>1. Open <a href="https://myaccount.google.com/security" target="_blank" rel="noreferrer">myaccount.google.com/security</a> and turn on <b>2-Step Verification</b>.</li>
          <li>2. Open <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">myaccount.google.com/apppasswords</a>, type a name like “Outreach” and tap Create.</li>
          <li>3. Copy the 16-letter password and paste it here. Your normal Gmail password will not work.</li>
        </ol>
      </div>
    </div>
  );
}

function InboxForm({ inbox, onClose, onSaved }: { inbox: Inbox | null; onClose: () => void; onSaved: (id: string) => void }) {
  const { run, busy } = useAction();
  const [form, setForm] = useState({ sender_name: inbox?.sender_name ?? '', email: inbox?.email ?? '', app_password: '', daily_limit: inbox?.daily_limit ?? 30, signature: inbox?.signature ?? '', active: inbox?.active ?? true });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: k === 'daily_limit' ? Number(e.target.value) : e.target.value });
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const result = await run(() => saveInbox({ data: { ...form, ...(inbox ? { id: inbox.id } : {}) } }), inbox ? 'Inbox updated' : 'Inbox added — testing the connection…');
    if (result) { onClose(); if (form.app_password) onSaved(result.id); }
  }
  return (
    <Modal title={inbox ? 'Edit inbox' : 'Add Gmail inbox'} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="form-grid">
          <label className="form-field">Sender name<input required value={form.sender_name} onChange={set('sender_name')} placeholder="Your name" /></label>
          <label className="form-field">Gmail address<input required type="email" value={form.email} onChange={set('email')} placeholder="you@gmail.com" disabled={!!inbox} /></label>
        </div>
        <label className="form-field">App Password<input type="password" value={form.app_password} onChange={set('app_password')} placeholder={inbox ? 'Leave empty to keep the current one' : 'abcd efgh ijkl mnop'} required={!inbox} autoComplete="off" /><small>16 letters from Google. Spaces are fine.</small></label>
        <label className="form-field">Daily send limit<input type="number" min={1} max={500} value={form.daily_limit} onChange={set('daily_limit')} /><small>30–50 a day per Gmail keeps the account safe.</small></label>
        <label className="form-field">Signature (optional)<textarea value={form.signature} onChange={set('signature')} placeholder={'Best,\nYour name'} /></label>
        <div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>Cancel</button><button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save inbox'}</button></div>
      </form>
    </Modal>
  );
}
