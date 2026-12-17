import { createFileRoute } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { UsersRound, Plus, Upload, Trash2, UserPlus, ArrowLeft, ShieldCheck, Sparkles, FileSpreadsheet, ClipboardList, Search } from 'lucide-react';
import { writeFirstLines } from '@/lib/growth.functions';
import { scanWebsites } from '@/lib/scan.functions';
import { Shell } from '@/features/outreach/shell';
import { workspaceOptions, pageHead } from '@/features/outreach/data';
import { useWorkspace, useAction, Modal, Heading, Empty } from '@/features/outreach/ui';
import { saveList, addContacts, deleteRecord, updateRecord, type Workspace } from '@/lib/outreach.functions';
import { deepVerifyList } from '@/lib/verify.functions';
import { importContacts, listContacts } from '@/lib/import.functions';
import { parseTable, guessColumn, buildLeads, buildEmailList, type Mapping, type LeadContact } from '@/lib/lead-import';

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
        <Heading eyebrow="CONTACTS" title="Your contact lists" text="Group the people you want to reach. Upload a leads CSV (store name, website, emails…) or paste a plain list of emails." action={<button className="button primary" onClick={() => setCreating(true)}><Plus size={17} />New list</button>} />
        <section className="panel">
          {data.lists.length === 0 ? <Empty icon={<UsersRound size={24} />} title="No lists yet" text="Create a list, then upload your leads CSV or paste your emails." action={<button className="button primary" onClick={() => setCreating(true)}><Plus size={15} />New list</button>} />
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
  const { run, busy } = useAction();
  const queryClient = useQueryClient();
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState('');
  async function verify() {
    let checked = 0, invalid = 0, risky = 0, closed = 0, mailboxes = 0, deep = false, keyProblem = '';
    for (let round = 0; round < 2000; round++) {
      const r = await run(() => deepVerifyList({ data: { list_id: list.id } }));
      if (!r) break;
      checked += r.checked; invalid += r.invalid; risky += r.risky; closed += r.closed; mailboxes += r.mailboxes; deep ||= r.deep; keyProblem ||= r.keyProblem;
      setProgress(`Checked ${checked} · ${invalid} invalid · ${r.remaining} left`);
      if (!r.remaining || (!r.checked && round > 2)) break;
    }
    const { toast } = await import('sonner');
    toast.success(`Deep check done: ${checked} checked · ${invalid} removed from sending (${closed} dead domains or closed stores${deep ? `, ${mailboxes} mailboxes that don’t exist` : ''}) · ${risky} risky kept (role or catch-all).`, { duration: 12000 });
    if (keyProblem) toast.error(`Mailbox checker key problem: ${keyProblem}. The free checks still ran.`);
    setProgress('');
    refresh();
  }
  const [lines, setLines] = useState('');
  async function aiLines() {
    let written = 0;
    for (let round = 0; round < 4000; round++) {
      const r = await run(() => writeFirstLines({ data: { list_id: list.id } }));
      if (!r) break;
      written += r.written;
      setLines(`${written} written · ${r.remaining} left`);
      if (!r.remaining || !r.written) break;
    }
    const { toast } = await import('sonner');
    toast.success(`AI wrote ${written} personal first lines. Use {{ai_line}} at the top of your first email.`);
    setLines('');
    refresh();
  }
  const [scanning, setScanning] = useState('');
  async function scan() {
    let scanned = 0, skipped = 0;
    for (let round = 0; round < 400; round++) {
      const r = await run(() => scanWebsites({ data: { list_id: list.id } }));
      if (!r) break;
      scanned += r.scanned; skipped += r.skipped;
      setScanning(`${scanned} scanned · ${r.remaining} left`);
      refresh();
      if (!r.remaining || !r.scanned) break;
    }
    const { toast } = await import('sonner');
    toast.success(`Scanned ${scanned} stores. ${skipped} were moved to a “skipped by scan” list (site down, locked or no products). Use {{scan_line}} in your first email.`);
    setScanning('');
    refresh();
  }
  const [adding, setAdding] = useState(false);
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const page = useInfiniteQuery({
    queryKey: ['workspace', 'list-contacts', list.id, search, status],
    queryFn: ({ pageParam }) => listContacts({ data: { list_id: list.id, search, status, offset: pageParam } }),
    initialPageParam: 0,
    getNextPageParam: (last, all) => (all.length * 100 < last.total ? all.length * 100 : undefined),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['workspace'] });
  const contacts = page.data?.pages.flatMap(p => p.rows) ?? [];
  const total = page.data?.pages[0]?.total ?? countOf(list);
  return <>
    <button className="text-link" onClick={onBack}><ArrowLeft size={14} />All lists</button>
    <Heading eyebrow="LIST" title={list.name} text={`${countOf(list).toLocaleString()} contacts`} action={<div className="toolbar"><button className="button secondary" disabled={busy} onClick={verify}><ShieldCheck size={15} />{progress || 'Deep verify emails'}</button><button className="button secondary" disabled={busy} onClick={scan}><Search size={15} />{scanning || 'Scan websites'}</button><button className="button secondary" disabled={busy} onClick={aiLines}><Sparkles size={15} />{lines || 'AI first lines'}</button><button className="button secondary" onClick={() => setAdding(true)}><UserPlus size={15} />Add one</button><button className="button primary" onClick={() => setImporting(true)}><Upload size={15} />Add leads / emails</button></div>} />
    <section className="panel">
      <div className="content-panel" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <form onSubmit={e => { e.preventDefault(); setSearch(typed.trim()); }} style={{ display: 'flex', gap: 6, flex: 1, minWidth: 220 }}><input className="search-input" placeholder="Search email, store, name, website" value={typed} onChange={e => setTyped(e.target.value)} /><button className="button secondary">Search</button></form>
        <select className="search-input" style={{ maxWidth: 170 }} value={status} onChange={e => setStatus(e.target.value)}><option value="">All statuses</option>{['active', 'replied', 'bounced', 'unsubscribed', 'invalid'].map(s => <option key={s}>{s}</option>)}</select>
      </div>
      {page.isLoading ? <p className="pagination-note">Loading contacts…</p> : contacts.length === 0 ? <Empty icon={<UsersRound size={24} />} title={search || status ? 'No matching contacts' : 'No contacts here yet'} text={search || status ? 'Try a different search.' : 'Tap “Add leads / emails” to upload a leads CSV or paste a list of emails.'} /> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Email</th><th>Store / company</th><th>Website</th><th>Name</th><th>Personal line (scan)</th><th>Check</th><th>Status</th><th /></tr></thead>
          <tbody>{contacts.map(c => (
            <tr key={c.id}>
              <td>{c.email}</td><td>{c.company}</td><td>{c.website}</td><td>{[c.first_name, c.last_name].filter(Boolean).join(' ')}</td><td style={{ whiteSpace: 'normal', minWidth: 260 }}>{c.custom_fields?.['scan_line'] || c.custom_fields?.['ai_line'] || (c.custom_fields?.['scan_skip'] ? `Skipped: ${c.custom_fields['scan_skip']}` : '—')}{c.custom_fields?.['scan_facts'] && <small className="variable-help" style={{ display: 'block', marginTop: 4 }}>{c.custom_fields['scan_facts']}</small>}</td><td>{CHECK_LABEL[c.email_check ?? ''] ?? '—'}</td>
              <td><select value={c.status} onChange={e => run(() => updateRecord({ data: { kind: 'contact', id: c.id, status: e.target.value as 'active' } })).then(refresh)}>{['active', 'replied', 'bounced', 'unsubscribed', 'invalid'].map(s => <option key={s}>{s}</option>)}</select></td>
              <td><button className="icon-button" aria-label="Delete contact" onClick={() => run(() => deleteRecord({ data: { table: 'contacts', id: c.id } })).then(refresh)}><Trash2 size={14} /></button></td>
            </tr>))}</tbody>
        </table></div>
      )}
      <p className="pagination-note">Showing {contacts.length.toLocaleString()} of {total.toLocaleString()}{page.hasNextPage && <> · <button className="text-link" disabled={page.isFetchingNextPage} onClick={() => page.fetchNextPage()}>{page.isFetchingNextPage ? 'Loading…' : 'Load 100 more'}</button></>}</p>
    </section>
    {importing && <ImportModal listId={list.id} onClose={() => { setImporting(false); refresh(); }} />}
    {adding && <AddContact listId={list.id} onClose={() => { setAdding(false); refresh(); }} />}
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

const CHECK_LABEL: Record<string, string> = { valid: '✓ valid', role: '⚠ role address', catch_all: '⚠ catch-all domain', unknown: '⚠ unknown', bad_syntax: '✗ bad format', typo_domain: '✗ typo domain', disposable: '✗ disposable', placeholder: '✗ fake / placeholder', no_domain: '✗ domain doesn’t exist', no_mail_server: '✗ no mail server', parked_domain: '✗ domain for sale', store_closed: '✗ store closed', mailbox_not_found: '✗ mailbox doesn’t exist', bounced_before: '✗ bounced before' };
const MAPPINGS: { value: Mapping; label: string }[] = [
  { value: 'email', label: 'Email(s) — finds every email in it' }, { value: 'company', label: 'Store / company name' }, { value: 'website', label: 'Website / store link' },
  { value: 'first_name', label: 'First name' }, { value: 'last_name', label: 'Last name' }, { value: 'full_name', label: 'Full name (split into first/last)' },
];

/** Sends contacts in batches of 500 with a progress line; a failed batch is retried once and never stops the rest. */
async function uploadAll(listId: string, contacts: LeadContact[], onProgress: (text: string) => void) {
  let added = 0, duplicates = 0, invalid = 0, failed = 0;
  for (let i = 0; i < contacts.length; i += 500) {
    const batch = contacts.slice(i, i + 500);
    let r: Awaited<ReturnType<typeof importContacts>> | null = null;
    for (let attempt = 0; attempt < 2 && !r; attempt++) r = await importContacts({ data: { list_id: listId, contacts: batch } }).catch(() => null);
    if (r) { added += r.added; duplicates += r.duplicates; invalid += r.invalid; } else failed += batch.length;
    onProgress(`Importing… ${Math.min(i + 500, contacts.length).toLocaleString()} of ${contacts.length.toLocaleString()} (${added.toLocaleString()} added)`);
  }
  return { added, duplicates, invalid, failed };
}

function ImportModal({ listId, onClose }: { listId: string; onClose: () => void }) {
  const [tab, setTab] = useState<'leads' | 'emails'>('leads');
  return (
    <Modal title="Add leads or emails" onClose={onClose} wide>
      <div className="toolbar" style={{ justifyContent: 'flex-start', marginBottom: 14 }}>
        <button className={`button ${tab === 'leads' ? 'primary' : 'secondary'}`} onClick={() => setTab('leads')}><FileSpreadsheet size={15} />Leads (CSV with store info)</button>
        <button className={`button ${tab === 'emails' ? 'primary' : 'secondary'}`} onClick={() => setTab('emails')}><ClipboardList size={15} />Email list (paste or upload)</button>
      </div>
      {tab === 'leads' ? <LeadsImport listId={listId} onClose={onClose} /> : <EmailsImport listId={listId} onClose={onClose} />}
    </Modal>
  );
}

function Done({ result, onClose }: { result: { added: number; duplicates: number; invalid: number; failed: number }; onClose: () => void }) {
  return <>
    <div className="notice" style={{ whiteSpace: 'pre-line' }}>{`✅ ${result.added.toLocaleString()} contacts added to this list.`}{result.duplicates ? `\n${result.duplicates.toLocaleString()} were already in the list.` : ''}{result.invalid ? `\n${result.invalid.toLocaleString()} had a broken email format and were skipped.` : ''}{result.failed ? `\n⚠ ${result.failed.toLocaleString()} could not be saved (connection problem) — import the same file again to add them; nothing will be doubled.` : ''}</div>
    <div className="modal-actions"><button className="button primary" onClick={onClose}>Done</button></div>
  </>;
}

function LeadsImport({ listId, onClose }: { listId: string; onClose: () => void }) {
  const [rows, setRows] = useState<string[][]>([]);
  const [map, setMap] = useState<Mapping[]>([]);
  const [mode, setMode] = useState<'best' | 'all'>('best');
  const [error, setError] = useState('');
  const [fileName, setFileName] = useState('');
  const [progress, setProgress] = useState('');
  const [result, setResult] = useState<Awaited<ReturnType<typeof uploadAll>> | null>(null);
  const headers = rows[0] ?? [];
  const built = useMemo(() => (rows.length > 1 ? buildLeads(rows, map, mode) : null), [rows, map, mode]);

  async function onFile(file: File) {
    setError(''); setResult(null); setFileName(file.name);
    if (/\.(xlsx|xls|numbers|docx?)$/i.test(file.name)) { setError('Please save the file as CSV first (Excel/Google Sheets: File → Download/Save as → CSV), then upload the .csv here.'); return; }
    try {
      const parsed = parseTable(await file.text());
      if (parsed.length < 2) throw new Error('The file has no data rows. The first row should be the column names.');
      setRows(parsed); setMap((parsed[0] ?? []).map(h => guessColumn(h, parsed[0] ?? [])));
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not read the file.'); }
  }
  async function submit() {
    if (!built) return;
    setResult(await uploadAll(listId, built.contacts, setProgress));
    setProgress('');
  }
  if (result) return <Done result={result} onClose={onClose} />;
  return <>
    <label className="form-field">Leads file (.csv or .tsv — e.g. a StoreIndex export)<input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" onChange={e => e.target.files?.[0] && onFile(e.target.files[0])} /><small>First row = column names. Every email anywhere in a row is found — even several in one cell. Every other column is kept and can be used in emails, e.g. {'{{main_categories}}'}.</small></label>
    {error && <p className="error-note">{error}</p>}
    {headers.length > 0 && built && <>
      <div className="notice" style={{ whiteSpace: 'pre-line' }}>{`📄 ${fileName}: ${built.stats.rows.toLocaleString()} rows\n✅ ${built.stats.rowsWithEmail.toLocaleString()} stores with at least one email (${built.stats.emailsFound.toLocaleString()} emails found)\n➡ ${built.stats.contacts.toLocaleString()} contacts will be imported`}{built.stats.duplicates ? `\n${built.stats.duplicates.toLocaleString()} repeated emails merged` : ''}{built.stats.rowsWithout ? `\n${built.stats.rowsWithout.toLocaleString()} rows have no email anywhere and can't be emailed` : ''}</div>
      <div className="field-heading">Emails per store</div>
      <div className="check-group">
        <label><input type="radio" checked={mode === 'best'} onChange={() => setMode('best')} />One per store — the best one (validated / owner email first) · recommended, avoids pitching a store twice</label>
        <label><input type="radio" checked={mode === 'all'} onChange={() => setMode('all')} />Every email found (more contacts, same store may get several emails)</label>
      </div>
      <details style={{ margin: '10px 0' }}>
        <summary className="variable-help" style={{ cursor: 'pointer' }}>Check the columns ({map.filter(m => m === 'email').length} email column{map.filter(m => m === 'email').length === 1 ? '' : 's'} found)</summary>
        <div className="form-grid" style={{ marginTop: 10 }}>{headers.map((h, i) => (
          <label className="form-field" key={i}>{h || `Column ${i + 1}`} <small style={{ display: 'inline' }}>e.g. “{(rows[1]?.[i] ?? '').slice(0, 40)}”</small>
            <select value={map[i]} onChange={e => setMap(map.map((m, j) => (j === i ? e.target.value as Mapping : m)))}>
              {MAPPINGS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
              <option value="custom">Keep as extra info ({`{{${(h || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_')}}}`})</option>
              <option value="skip">Ignore</option>
            </select>
          </label>))}
        </div>
      </details>
    </>}
    {progress && <p className="variable-help"><b>{progress}</b> — keep this window open.</p>}
    <div className="modal-actions"><button className="button secondary" disabled={!!progress} onClick={onClose}>Cancel</button><button className="button primary" disabled={!!progress || !built?.contacts.length} onClick={submit}>{progress ? 'Importing…' : `Import ${(built?.contacts.length ?? 0).toLocaleString()} contacts`}</button></div>
  </>;
}

function EmailsImport({ listId, onClose }: { listId: string; onClose: () => void }) {
  const [textValue, setText] = useState('');
  const [progress, setProgress] = useState('');
  const [result, setResult] = useState<Awaited<ReturnType<typeof uploadAll>> | null>(null);
  const built = useMemo(() => buildEmailList(textValue), [textValue]);
  async function onFile(file: File) {
    if (/\.(xlsx|xls|numbers|docx?|pdf)$/i.test(file.name)) { setText(''); alert('Open that file, select everything, copy it and paste it in the box below — or save it as .csv/.txt first.'); return; }
    setText(await file.text());
  }
  if (result) return <Done result={result} onClose={onClose} />;
  return <>
    <label className="form-field">Paste emails<textarea rows={9} value={textValue} onChange={e => setText(e.target.value)} placeholder={'One per line, or separated by commas/spaces — any text works:\nowner@store.com\ninfo@brand.co, hello@shop.io'} /></label>
    <label className="form-field">…or upload a file (.txt or .csv)<input type="file" accept=".txt,.csv,.tsv,text/plain,text/csv" onChange={e => e.target.files?.[0] && onFile(e.target.files[0])} /></label>
    {textValue && <div className="notice">{built.found.toLocaleString()} unique email{built.found === 1 ? '' : 's'} found. Each one's website is filled from its domain (not for Gmail/Yahoo etc.), so AI first lines can still work.</div>}
    {progress && <p className="variable-help"><b>{progress}</b> — keep this window open.</p>}
    <div className="modal-actions"><button className="button secondary" disabled={!!progress} onClick={onClose}>Cancel</button><button className="button primary" disabled={!!progress || !built.contacts.length} onClick={async () => { setResult(await uploadAll(listId, built.contacts, setProgress)); setProgress(''); }}>{progress ? 'Importing…' : `Import ${built.contacts.length.toLocaleString()} emails`}</button></div>
  </>;
}
