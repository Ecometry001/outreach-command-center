import { createFileRoute } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { UsersRound, Plus, Upload, Trash2, UserPlus, ArrowLeft, ShieldCheck, Sparkles } from 'lucide-react';
import { writeFirstLines } from '@/lib/growth.functions';
import { Shell } from '@/features/outreach/shell';
import { workspaceOptions, pageHead } from '@/features/outreach/data';
import { useWorkspace, useAction, Modal, Heading, Empty } from '@/features/outreach/ui';
import { saveList, addContacts, deleteRecord, updateRecord, verifyList, type Workspace } from '@/lib/outreach.functions';
import { parseCsv, validEmail } from '@/lib/outreach-rules';

export const Route = createFileRoute('/_authenticated/lists')({
  head: () => pageHead('Lists'),
  loader: ({ context }) => context.queryClient.ensureQueryData(workspaceOptions()),
  component: Page,
});

type List = Workspace['lists'][number];
const countOf = (list: List) => ((list as unknown as { contacts?: { count: number }[] }).contacts?.[0]?.count ?? 0);

function Page() {
  const data = useWorkspace();
  const { run, busy } = useAction();
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = data.lists.find(l => l.id === openId);

  return (
    <Shell title="Lists" unread={data.stats['unread'] ?? 0}>
      {open ? <ListDetail list={open} onBack={() => setOpenId(null)} /> : <>
        <Heading eyebrow="CONTACTS" title="Your contact lists" text="Group the people you want to reach. Import a CSV or add them one by one." action={<button className="button primary" onClick={() => setCreating(true)}><Plus size={17} />New list</button>} />
        <section className="panel">
          {data.lists.length === 0 ? <Empty icon={<UsersRound size={24} />} title="No lists yet" text="Create a list, then import your leads from a CSV file." action={<button className="button primary" onClick={() => setCreating(true)}><Plus size={15} />New list</button>} />
            : data.lists.map(list => (
              <div className="list-item" key={list.id}>
                <span className="reply-avatar"><UsersRound size={16} /></span>
                <div><h3>{list.name}</h3><p>{countOf(list)} contacts</p></div>
                <button className="button secondary" onClick={() => setOpenId(list.id)}>Open</button>
                <button className="icon-button" aria-label="Delete list" disabled={busy} onClick={() => { if (confirm(`Delete “${list.name}” and its contacts?`)) run(() => deleteRecord({ data: { table: 'contact_lists', id: list.id } }), 'List deleted'); }}><Trash2 size={15} /></button>
              </div>
            ))}
        </section>
      </>}
      {creating && <NewList onClose={() => setCreating(false)} onCreated={id => { setCreating(false); setOpenId(id); }} />}
    </Shell>
  );
}

function NewList({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { run, busy } = useAction();
  const [name, setName] = useState('');
  return (
    <Modal title="New list" onClose={onClose}>
      <form onSubmit={async e => { e.preventDefault(); const r = await run(() => saveList({ data: { name } }), 'List created'); if (r) onCreated(r.id); }}>
        <label className="form-field">List name<input autoFocus required value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Shopify stores – December" /></label>
        <div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>Cancel</button><button className="button primary" disabled={busy}>Create list</button></div>
      </form>
    </Modal>
  );
}

function ListDetail({ list, onBack }: { list: List; onBack: () => void }) {
  const data = useWorkspace();
  const { run, busy } = useAction();
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState('');
  async function verify() {
    let checked = 0, invalid = 0, risky = 0;
    for (let round = 0; round < 200; round++) {
      const r = await run(() => verifyList({ data: { list_id: list.id } }));
      if (!r) break;
      checked += r.checked; invalid += r.invalid; risky += r.risky;
      setProgress(`Checked ${checked} · ${invalid} invalid · ${r.remaining} left`);
      if (!r.remaining || (!r.checked && round > 2)) break;
    }
    const { toast } = await import('sonner');
    toast.success(`Verification done: ${checked} checked, ${invalid} invalid removed from sending, ${risky} role addresses (info@, sales@) kept but risky.`);
    setProgress('');
  }
  const [lines, setLines] = useState('');
  async function aiLines() {
    let written = 0;
    for (let round = 0; round < 400; round++) {
      const r = await run(() => writeFirstLines({ data: { list_id: list.id } }));
      if (!r) break;
      written += r.written;
      setLines(`${written} written · ${r.remaining} left`);
      if (!r.remaining || !r.written) break;
    }
    const { toast } = await import('sonner');
    toast.success(`AI wrote ${written} personal first lines. Use {{ai_line}} at the top of your first email.`);
    setLines('');
  }
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState('');
  const contacts = data.contacts.filter(c => c.list_id === list.id && (!search || `${c.email} ${c.first_name} ${c.company}`.toLowerCase().includes(search.toLowerCase())));
  return <>
    <button className="text-link" onClick={onBack}><ArrowLeft size={14} />All lists</button>
    <Heading eyebrow="LIST" title={list.name} text={`${countOf(list)} contacts`} action={<div className="toolbar"><button className="button secondary" disabled={busy} onClick={verify}><ShieldCheck size={15} />{progress || 'Verify emails'}</button><button className="button secondary" disabled={busy} onClick={aiLines}><Sparkles size={15} />{lines || 'AI first lines'}</button><button className="button secondary" onClick={() => setAdding(true)}><UserPlus size={15} />Add contact</button><button className="button primary" onClick={() => setImporting(true)}><Upload size={15} />Import CSV</button></div>} />
    <section className="panel">
      <div className="content-panel"><input className="search-input" placeholder="Search contacts" value={search} onChange={e => setSearch(e.target.value)} /></div>
      {contacts.length === 0 ? <Empty icon={<UsersRound size={24} />} title="No contacts here yet" text="Import a CSV with an email column, or add contacts manually." /> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Email</th><th>First name</th><th>Company</th><th>Website</th><th>AI first line</th><th>Check</th><th>Status</th><th /></tr></thead>
          <tbody>{contacts.map(c => (
            <tr key={c.id}>
              <td>{c.email}</td><td>{c.first_name}</td><td>{c.company}</td><td>{c.website}</td><td style={{ whiteSpace: 'normal', minWidth: 220 }}>{String((c.custom_fields as Record<string, unknown> | null)?.['ai_line'] ?? '—')}</td><td>{CHECK_LABEL[(c as { email_check?: string | null }).email_check ?? ''] ?? '—'}</td>
              <td><select value={c.status} onChange={e => run(() => updateRecord({ data: { kind: 'contact', id: c.id, status: e.target.value as 'active' } }))}>{['active', 'replied', 'bounced', 'unsubscribed', 'invalid'].map(s => <option key={s}>{s}</option>)}</select></td>
              <td><button className="icon-button" aria-label="Delete contact" onClick={() => run(() => deleteRecord({ data: { table: 'contacts', id: c.id } }))}><Trash2 size={14} /></button></td>
            </tr>))}</tbody>
        </table></div>
      )}
      <p className="pagination-note">Showing up to 200 most recent contacts.</p>
    </section>
    {importing && <CsvImport listId={list.id} onClose={() => setImporting(false)} />}
    {adding && <AddContact listId={list.id} onClose={() => setAdding(false)} />}
  </>;
}

function AddContact({ listId, onClose }: { listId: string; onClose: () => void }) {
  const { run, busy } = useAction();
  const [c, setC] = useState({ email: '', first_name: '', last_name: '', company: '', website: '' });
  const set = (k: keyof typeof c) => (e: React.ChangeEvent<HTMLInputElement>) => setC({ ...c, [k]: e.target.value });
  return (
    <Modal title="Add contact" onClose={onClose}>
      <form onSubmit={async e => { e.preventDefault(); const r = await run(() => addContacts({ data: { list_id: listId, contacts: [{ ...c, custom_fields: {} }] } }), r => r.added ? 'Contact added' : 'That email is already in this list'); if (r) onClose(); }}>
        <label className="form-field">Email<input type="email" required value={c.email} onChange={set('email')} /></label>
        <div className="form-grid">
          <label className="form-field">First name<input value={c.first_name} onChange={set('first_name')} /></label>
          <label className="form-field">Last name<input value={c.last_name} onChange={set('last_name')} /></label>
          <label className="form-field">Company<input value={c.company} onChange={set('company')} /></label>
          <label className="form-field">Website<input value={c.website} onChange={set('website')} /></label>
        </div>
        <div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>Cancel</button><button className="button primary" disabled={busy}>Add</button></div>
      </form>
    </Modal>
  );
}

const CHECK_LABEL: Record<string, string> = { valid: '✓ valid', role: '⚠ role address', bad_syntax: '✗ bad format', disposable: '✗ disposable', no_mail_server: '✗ no mail server' };
const FIELDS = ['email', 'first_name', 'last_name', 'company', 'website'] as const;
const guess = (header: string) => {
  const h = header.toLowerCase().replace(/[^a-z]/g, '');
  if (h.includes('email') || h === 'mail') return 'email';
  if (h === 'firstname' || h === 'first' || h === 'name' || h === 'fname') return 'first_name';
  if (h === 'lastname' || h === 'last' || h === 'surname' || h === 'lname') return 'last_name';
  if (h.includes('company') || h.includes('store') || h.includes('brand') || h.includes('business')) return 'company';
  if (h.includes('website') || h.includes('url') || h.includes('domain') || h === 'site') return 'website';
  return 'custom';
};

function CsvImport({ listId, onClose }: { listId: string; onClose: () => void }) {
  const { run, busy } = useAction();
  const [rows, setRows] = useState<string[][]>([]);
  const [map, setMap] = useState<string[]>([]);
  const [error, setError] = useState('');
  const headers = rows[0] ?? [];
  const contacts = useMemo(() => rows.slice(1).map(r => {
    const base: Record<string, string> = { email: '', first_name: '', last_name: '', company: '', website: '' };
    const custom_fields: Record<string, string> = {};
    r.forEach((v, i) => { const m = map[i]; const value = (v ?? '').trim(); if (!m || m === 'skip' || !value) return; if (m === 'custom') custom_fields[(headers[i] ?? `field${i}`).trim().toLowerCase().replace(/\s+/g, '_')] = value; else base[m] = value; });
    return { email: (base['email'] ?? '').toLowerCase(), first_name: base['first_name'] ?? '', last_name: base['last_name'] ?? '', company: base['company'] ?? '', website: base['website'] ?? '', custom_fields };
  }), [rows, map, headers]);
  const valid = contacts.filter(c => validEmail(c.email));

  async function onFile(file: File) {
    setError('');
    try {
      const parsed = parseCsv(await file.text());
      if (parsed.length < 2) throw new Error('The file has no data rows.');
      setRows(parsed); setMap((parsed[0] ?? []).map(guess));
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not read the file.'); }
  }
  async function submit() {
    let added = 0, dupes = 0;
    for (let i = 0; i < valid.length; i += 1000) {
      const r = await run(() => addContacts({ data: { list_id: listId, contacts: valid.slice(i, i + 1000) as never } }));
      if (!r) return;
      added += r.added; dupes += r.duplicates;
    }
    const { toast } = await import('sonner');
    toast.success(`Imported ${added} contacts${dupes ? ` · ${dupes} duplicates skipped` : ''}${contacts.length - valid.length ? ` · ${contacts.length - valid.length} invalid emails skipped` : ''}`);
    onClose();
  }
  return (
    <Modal title="Import contacts from CSV" onClose={onClose} wide>
      <label className="form-field">CSV file<input type="file" accept=".csv,text/csv" onChange={e => e.target.files?.[0] && onFile(e.target.files[0])} /><small>The first row must be the column names. One column must contain email addresses.</small></label>
      {error && <p className="error-note">{error}</p>}
      {headers.length > 0 && <>
        <div className="field-heading">Match your columns</div>
        <div className="form-grid">{headers.map((h, i) => (
          <label className="form-field" key={i}>{h || `Column ${i + 1}`}
            <select value={map[i]} onChange={e => setMap(map.map((m, j) => j === i ? e.target.value : m))}>
              {FIELDS.map(f => <option key={f} value={f}>{f.replace('_', ' ')}</option>)}
              <option value="custom">custom field ({`{{${(h || '').trim().toLowerCase().replace(/\s+/g, '_')}}}`})</option>
              <option value="skip">skip</option>
            </select>
          </label>))}
        </div>
        <div className="notice">{valid.length} valid contacts ready{contacts.length - valid.length ? `, ${contacts.length - valid.length} rows without a valid email will be skipped` : ''}.</div>
      </>}
      <div className="modal-actions"><button className="button secondary" onClick={onClose}>Cancel</button><button className="button primary" disabled={busy || !valid.length || !map.includes('email')} onClick={submit}>{busy ? 'Importing…' : `Import ${valid.length} contacts`}</button></div>
    </Modal>
  );
}
