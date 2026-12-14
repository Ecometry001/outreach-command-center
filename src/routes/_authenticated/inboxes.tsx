import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { Mail, Plus, Pencil, Trash2, PlugZap, KeyRound, FlaskConical } from 'lucide-react';
import { Shell } from '@/features/outreach/shell';
import { workspaceOptions, pageHead } from '@/features/outreach/data';
import { useWorkspace, useAction, Modal, Heading, Empty, when } from '@/features/outreach/ui';
import { saveInbox, testInbox, updateRecord, deleteRecord, sendTestEmail, type Workspace } from '@/lib/outreach.functions';
import { spamCheck } from '@/lib/outreach-rules';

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
  const [testMail, setTestMail] = useState<string | 'any' | null>(null);
  const sentToday = (id: string) => data.sent.filter(s => s.inbox_id === id && new Date(s.sent_at).toDateString() === new Date().toDateString()).length;

  async function test(id: string) {
    setTesting(id);
    await run(() => testInbox({ data: { id } }), r => r.message);
    setTesting(null);
  }

  return (
    <Shell title="Inboxes" unread={data.stats['unread'] ?? 0}>
      <Heading eyebrow="SENDING ACCOUNTS" title="Your Gmail inboxes" text="Add as many Gmail accounts as you like. Campaigns rotate between them." action={<div className="toolbar">{data.inboxes.some(i => i.status === 'connected') && <button className="button secondary" onClick={() => setTestMail('any')}><FlaskConical size={16} />Test email</button>}<button className="button primary" onClick={() => setEditing('new')}><Plus size={17} />Add inbox</button></div>} />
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
                {inbox.status === 'connected' && <button className="button secondary" onClick={() => setTestMail(inbox.id)}><FlaskConical size={14} />Send test</button>}
                <button className="icon-button" aria-label="Edit" onClick={() => setEditing(inbox)}><Pencil size={15} /></button>
                <button className="icon-button" aria-label="Delete" disabled={busy} onClick={() => { if (confirm(`Remove ${inbox.email}?`)) run(() => deleteRecord({ data: { table: 'inboxes', id: inbox.id } }), 'Inbox removed'); }}><Trash2 size={15} /></button>
              </div>
            </section>
          ))}
        </div>
      )}
      {testMail && <TestEmail inboxes={data.inboxes.filter(i => i.status === 'connected')} initial={testMail === 'any' ? null : testMail} onClose={() => setTestMail(null)} />}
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
  const [form, setForm] = useState({ sender_name: inbox?.sender_name ?? '', email: inbox?.email ?? '', app_password: '', daily_limit: inbox?.daily_limit ?? 500, signature: inbox?.signature ?? '', active: inbox?.active ?? true });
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
        <label className="form-field">Daily send limit<input type="number" min={1} max={500} value={form.daily_limit} onChange={set('daily_limit')} /><small>Gmail’s maximum is about 500 a day. New or cold Gmails are safer at 50–100.</small></label>
        <label className="form-field">Signature (optional)<textarea value={form.signature} onChange={set('signature')} placeholder={'Best,\nYour name'} /></label>
        <div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>Cancel</button><button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save inbox'}</button></div>
      </form>
    </Modal>
  );
}

function TestEmail({ inboxes, initial, onClose }: { inboxes: Inbox[]; initial: string | null; onClose: () => void }) {
  const { run, busy } = useAction();
  const [f, setF] = useState({ inbox_id: initial ?? inboxes[0]?.id ?? '', to: '', subject: 'Quick question about {{company|your store}}', body: 'Hi {{first_name|there}},\n\nI came across {{company|your store}} and had a quick idea to help you get more sales from your website.\n\nWould you be open to a short chat this week?\n' });
  const check = spamCheck(f.subject, f.body);
  const [sent, setSent] = useState(false);
  return (
    <Modal title="Send a test email" onClose={onClose} wide>
      <p className="variable-help">Send a sample to one of your own addresses (Gmail, Outlook, Yahoo) to see if it lands in the Inbox, Promotions or Spam. Variables are filled with sample data (first name “Alex”, company “Sample Store”).</p>
      <form onSubmit={async e => { e.preventDefault(); const r = await run(() => sendTestEmail({ data: f }), 'Test email sent — check that inbox now'); if (r) setSent(true); }}>
        <div className="form-grid">
          <label className="form-field">Send from<select value={f.inbox_id} onChange={e => setF({ ...f, inbox_id: e.target.value })}>{inboxes.map(i => <option key={i.id} value={i.id}>{i.email}</option>)}</select></label>
          <label className="form-field">Send to (your test address)<input type="email" required value={f.to} onChange={e => setF({ ...f, to: e.target.value })} placeholder="yourother@gmail.com" /></label>
        </div>
        <label className="form-field">Subject<input required value={f.subject} onChange={e => setF({ ...f, subject: e.target.value })} /></label>
        <label className="form-field">Message<textarea required rows={8} value={f.body} onChange={e => setF({ ...f, body: e.target.value })} /></label>
        <div className={check.warnings.length ? 'help-box' : 'notice'} style={{ display: 'block', margin: '6px 0' }}>
          <strong>Inbox score: {check.score}/10</strong>
          {check.warnings.length ? <ul className="variable-help" style={{ marginTop: 6 }}>{check.warnings.map(w => <li key={w}>• {w}</li>)}</ul> : <p className="variable-help" style={{ marginTop: 4 }}>Looks clean. Plain, short and personal emails land in the inbox best.</p>}
        </div>
        {sent && <div className="notice">Sent. Open the test address and check Inbox, Promotions and Spam. If it’s in Spam, simplify the text, remove links and warm up the Gmail with normal emails first.</div>}
        <div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>Close</button><button className="button primary" disabled={busy || !f.inbox_id}>{busy ? 'Sending…' : sent ? 'Send again' : 'Send test'}</button></div>
      </form>
    </Modal>
  );
}
