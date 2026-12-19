import { createFileRoute } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { UsersRound, Plus, Upload, Trash2, UserPlus, ArrowLeft, ShieldCheck, FileSpreadsheet, ClipboardList, Search, Mail, CheckCircle2, Clock } from 'lucide-react';
import { scanWebsites, scanStats } from '@/lib/scan.functions';
import { personalize } from '@/lib/outreach-rules';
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
  const [scanning, setScanning] = useState('');
  async function scan() {
    let scanned = 0, skipped = 0;
    for (let round = 0; round < 400; round++) {
      const r = await run(() => scanWebsites({ data: { list_id: list.id } }));
      if (!r) break;
      scanned += r.scanned; skipped += r.skipped;
      setScanning(`Scanning… ${r.remaining.toLocaleString()} left`);
      refresh(); stats.refetch();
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
  const stats = useQuery({ queryKey: ['scan-stats', list.id], queryFn: () => scanStats({ data: { list_id: list.id } }), refetchInterval: 20000 });
  const st = stats.data;
  const wsData = useWorkspace();
  type Camp = { name: string; state: string; created_at: string; campaign_lists?: { list_id: string }[]; campaign_steps?: { position: number; subject: string; body: string }[] };
  const campaign = (wsData.campaigns as unknown as Camp[]).filter(c => c.state !== 'completed' && c.campaign_lists?.some(l => l.list_id === list.id)).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const first = campaign?.campaign_steps?.find(s => s.position === 0);
  const template = first ?? DEFAULT_EMAIL;
  return <>
    <style>{LIST_CSS}</style>
    <button className="text-link" onClick={onBack}><ArrowLeft size={14} />All lists</button>
    <Heading eyebrow="LIST" title={list.name} text={`${countOf(list).toLocaleString()} stores`} action={<button className="button primary" onClick={() => setImporting(true)}><Upload size={15} />Add leads / emails</button>} />

    <section className="panel scan-card">
      <div className="scan-top">
        <div>
          <h2>Personal email for every store</h2>
          <p>Scan reads each store’s website and writes an email about <b>their</b> products and what their site is missing. Dead, locked and empty stores are moved out automatically.</p>
        </div>
        <button className="button primary" disabled={busy || !!scanning || (st != null && st.pending === 0)} onClick={scan}><Search size={15} />{scanning || (st && st.pending === 0 && st.ready > 0 ? 'All scanned' : 'Scan websites')}</button>
      </div>
      {st && <>
        <div className="scan-bar"><i style={{ width: `${st.total ? Math.round(((st.total - st.pending) / st.total) * 100) : 0}%` }} /></div>
        <div className="scan-stats">
          <span><CheckCircle2 size={13} /> <b>{st.ready.toLocaleString()}</b> ready</span>
          <span><Clock size={13} /> <b>{st.pending.toLocaleString()}</b> waiting for scan</span>
          <span><Trash2 size={13} /> <b>{st.skipped.toLocaleString()}</b> skipped (moved to “{list.name} — skipped by scan”)</span>
        </div>
      </>}
      <div className={`scan-campaign ${campaign ? '' : 'warn'}`}>
        <Mail size={14} />
        {campaign
          ? <span>Campaign <b>{campaign.name}</b> uses this list. The email under each store below is <b>exactly what it will send</b> (your inbox signature is added at the end).</span>
          : <span>No campaign uses this list yet. Create one and pick this list. The preview below uses the standard personal email.</span>}
      </div>
      <div className="scan-tools">
        <button className="button secondary" disabled={busy} onClick={verify}><ShieldCheck size={15} />{progress || 'Deep verify emails'}</button>
        <button className="button secondary" onClick={() => setAdding(true)}><UserPlus size={15} />Add one store</button>
      </div>
    </section>

    <section className="panel">
      <div className="content-panel list-filters">
        <form onSubmit={e => { e.preventDefault(); setSearch(typed.trim()); }}><input className="search-input" placeholder="Search store, email or website" value={typed} onChange={e => setTyped(e.target.value)} /><button className="button secondary">Search</button></form>
        <select className="search-input" value={status} onChange={e => setStatus(e.target.value)}><option value="">All statuses</option>{['active', 'replied', 'bounced', 'unsubscribed', 'invalid'].map(s => <option key={s}>{s}</option>)}</select>
      </div>
      {page.isLoading ? <p className="pagination-note">Loading stores…</p> : contacts.length === 0 ? <Empty icon={<UsersRound size={24} />} title={search || status ? 'No matching stores' : 'No stores here yet'} text={search || status ? 'Try a different search.' : 'Tap “Add leads / emails” to upload a leads CSV or paste a list of emails.'} /> : (
        <div className="store-list">{contacts.map(c => {
          const f = c.custom_fields ?? {};
          const ready = !!f['scan_line'];
          const fields = { ...f, email: c.email, first_name: c.first_name, last_name: c.last_name, company: c.company, website: c.website };
          return (
            <article className="store-card" key={c.id}>
              <header>
                <div className="store-name"><strong>{c.company || c.website || c.email}</strong><small>{c.website}{c.website && ' · '}{c.email}</small></div>
                <span className={`pill ${ready ? 'ok' : f['scan_skip'] ? 'bad' : 'wait'}`}>{ready ? 'Ready' : f['scan_skip'] ? `Skipped: ${f['scan_skip']}` : 'Waiting for scan'}</span>
                <select className="mini-select" value={c.status} onChange={e => run(() => updateRecord({ data: { kind: 'contact', id: c.id, status: e.target.value as 'active' } })).then(refresh)}>{['active', 'replied', 'bounced', 'unsubscribed', 'invalid'].map(s => <option key={s}>{s}</option>)}</select>
                <button className="icon-button" aria-label="Delete store" onClick={() => run(() => deleteRecord({ data: { table: 'contacts', id: c.id } })).then(refresh)}><Trash2 size={14} /></button>
              </header>
              {ready ? (
                <div className="mail-preview">
                  <div className="mail-subject"><span>Subject</span>{personalize(template.subject, fields, () => 0)}</div>
                  <div className="mail-body">{personalize(template.body, fields, () => 0)}</div>
                </div>
              ) : <p className="mail-wait">{f['scan_skip'] ? 'This store won’t be emailed.' : 'Tap “Scan websites” above. This store’s personal email appears here once its website is read.'}</p>}
              {f['scan_facts'] && <div className="facts">{f['scan_facts'].split(' · ').map(x => { const m = /^(.+) (yes|no)$/.exec(x); const label = m ? ({ IG: 'Instagram', FB: 'Facebook', video: 'Product video', reviews: 'Reviews', blog: 'Blog' } as Record<string, string>)[m[1]!] ?? m[1] : x; return <span key={x} className={m ? (m[2] === 'yes' ? 'yes' : 'no') : ''}>{m ? `${m[2] === 'yes' ? '✓' : '✗'} ${label}` : x}</span>; })}</div>}
              {CHECK_LABEL[c.email_check ?? ''] && <small className="variable-help">Email check: {CHECK_LABEL[c.email_check ?? '']}</small>}
            </article>
          );
        })}</div>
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

export const DEFAULT_EMAIL = {
  subject: 'Quick idea for {{scan_store|company}}',
  body: 'Hi there,\n\n{{scan_line}}\n\nBefore I say more, I’d love to show you one of the best ways to build {{scan_store|company}}’s social and brand reputation, which is exactly what your website needs to turn visitors into buyers. I’ve put it together around your {{scan_item|products}}, and it’s free to see.\n\nWant me to send it over?',
};
const LIST_CSS = `.scan-card{padding:20px;margin-bottom:18px}.scan-top{display:flex;gap:16px;align-items:flex-start;justify-content:space-between}.scan-top h2{font-size:15px}.scan-top p{font-size:11px;margin-top:6px;max-width:620px;line-height:1.7}.scan-bar{height:6px;background:var(--muted);border-radius:6px;overflow:hidden;margin:16px 0 10px}.scan-bar i{display:block;height:100%;background:var(--success);transition:width .4s}.scan-stats{display:flex;flex-wrap:wrap;gap:8px 18px;font-size:11px;color:var(--muted-foreground)}.scan-stats span{display:inline-flex;align-items:center;gap:5px}.scan-stats b{color:var(--foreground)}.scan-campaign{display:flex;gap:8px;align-items:flex-start;margin-top:14px;padding:11px 12px;border-radius:8px;background:var(--success-soft);color:var(--foreground);font-size:11px;line-height:1.6}.scan-campaign svg{flex-shrink:0;margin-top:2px;color:var(--success)}.scan-campaign.warn{background:var(--warning-soft)}.scan-campaign.warn svg{color:var(--warning)}.scan-tools{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}.list-filters{display:flex;gap:8px;flex-wrap:wrap}.list-filters form{display:flex;gap:6px;flex:1;min-width:220px}.list-filters select{max-width:170px}.store-list{display:grid;gap:12px;padding:0 20px 8px}.store-card{border:1px solid var(--border);border-radius:10px;padding:14px 16px;background:var(--card)}.store-card header{display:flex;align-items:center;gap:8px}.store-name{flex:1;min-width:0}.store-name strong{display:block;font-size:13px}.store-name small{display:block;font-size:10px;color:var(--muted-foreground);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pill{font-size:10px;padding:4px 8px;border-radius:999px;white-space:nowrap}.pill.ok{background:var(--success-soft);color:var(--success)}.pill.wait{background:var(--muted);color:var(--muted-foreground)}.pill.bad{background:color-mix(in oklch,var(--destructive) 12%,transparent);color:var(--destructive)}.mini-select{font-size:10px;border:1px solid var(--border);border-radius:6px;padding:4px 6px;background:var(--card)}.mail-preview{margin-top:12px;border-radius:8px;background:var(--muted);padding:12px 14px}.mail-subject{font-size:12px;font-weight:600;padding-bottom:8px;margin-bottom:8px;border-bottom:1px solid var(--border)}.mail-subject span{font-size:9px;font-weight:500;letter-spacing:.8px;text-transform:uppercase;color:var(--muted-foreground);margin-right:8px}.mail-body{white-space:pre-wrap;font-size:12px;line-height:1.7}.mail-wait{margin-top:10px;font-size:11px;color:var(--muted-foreground)}.facts{display:flex;flex-wrap:wrap;gap:5px;margin-top:10px}.facts span{font-size:9px;padding:3px 7px;border-radius:5px;background:var(--muted);color:var(--muted-foreground)}.facts span.no{background:var(--warning-soft);color:var(--warning)}.facts span.yes{background:var(--success-soft);color:var(--success)}@media(max-width:600px){.scan-top{flex-direction:column}.scan-top .button{width:100%}.store-list{padding:0 12px 8px}.store-card header{flex-wrap:wrap}.store-name{flex-basis:100%}.list-filters select{max-width:none}}`;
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
