import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { ScanSearch, Copy, Globe, Mail, Phone, MessageCircle, CheckCircle2, CircleDashed, Download, Trash2, ShoppingCart } from 'lucide-react';
import { toast } from 'sonner';
import { Shell } from '@/features/outreach/shell';
import { workspaceOptions, pageHead } from '@/features/outreach/data';
import { useWorkspace, Heading } from '@/features/outreach/ui';
import { extractFromSite, extractFromEmail } from '@/lib/extractor.functions';
import { findEmails, findPhones, findSocials } from '@/lib/extractor';
import { quickCheck } from '@/lib/verify-rules';

export const Route = createFileRoute('/_authenticated/extractor')({
  head: () => pageHead('Extractor'),
  loader: ({ context }) => context.queryClient.ensureQueryData(workspaceOptions()),
  component: Page,
});

type SiteResult = Awaited<ReturnType<typeof extractFromSite>>;
type EmailResult = Awaited<ReturnType<typeof extractFromEmail>>;
type Tab = 'scan' | 'bulk' | 'paste' | 'email' | 'verify' | 'history';
type Mode = 'single' | 'quick' | 'deep';

const css = `.ex .muted{color:var(--muted-foreground)}.ex .link-button{background:none;border:0;padding:0;color:var(--foreground);cursor:pointer;font:inherit;text-align:left}.ex .link-button:hover{color:var(--primary)}.ex .tag{display:inline-block;font-size:10px;border-radius:4px;padding:1px 6px;margin-left:6px;vertical-align:middle;background:var(--muted);color:var(--muted-foreground)}.ex .tag.good{background:var(--success-soft);color:var(--success)}.ex .tag.bad{background:color-mix(in oklch,var(--destructive) 14%,transparent);color:var(--destructive)}.ex textarea,.ex input[type=text],.ex input[type=email]{width:100%;font:inherit;padding:10px;border-radius:8px;border:1px solid var(--border);background:var(--card);color:var(--foreground)}.ex textarea{resize:vertical}.ex .card{border:1px solid var(--border);border-radius:10px;padding:14px;background:var(--card)}.ex .tabs{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:14px}.ex .tabs button{font-size:12px;padding:8px 14px;border-radius:7px;border:1px solid var(--border);background:var(--card);color:var(--muted-foreground);cursor:pointer}.ex .tabs button.on{background:var(--primary);color:var(--primary-foreground);border-color:var(--primary)}.ex .opts{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.ex .opts button{font-size:12px;padding:6px 10px;border-radius:999px;border:1px solid var(--border);background:var(--card);color:var(--muted-foreground);cursor:pointer}.ex .opts button.on{border-color:var(--primary);color:var(--primary);background:var(--primary-soft)}.ex .row{display:grid;gap:10px}`;

const copy = (text: string, what = 'Copied') => { void navigator.clipboard.writeText(text).then(() => toast.success(what)); };
const EXTRA_DEFAULTS = ['/policies/privacy-policy', '/policies/terms-of-service', '/policies/refund-policy', '/pages/contact', '/pages/about-us', '/privacy-policy'];
const HISTORY_KEY = 'extractor-history';

function toCsv(sites: SiteResult[]) {
  const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const rows = [['website', 'store', 'best_email', 'all_emails', 'phones', 'whatsapp', 'instagram', 'tiktok', 'facebook', 'note']];
  for (const s of sites) {
    const best = s.emails.find(e => !e.noReply)?.email ?? '';
    rows.push([s.site, s.store, best, s.emails.map(e => e.email).join(' '), s.phones.join(' '), s.whatsapp.join(' '), s.socials['Instagram'] ?? '', s.socials['TikTok'] ?? '', s.socials['Facebook'] ?? '', s.note]);
  }
  return rows.map(r => r.map(q).join(',')).join('\n');
}

function download(name: string, text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  a.download = name; a.click();
}

function Page() {
  const data = useWorkspace();
  const [tab, setTab] = useState<Tab>('scan');
  const [mode, setMode] = useState<Mode>('quick');
  const [focus, setFocus] = useState<'all' | 'contact'>('all');
  const [checkout, setCheckout] = useState(false);
  const [extra, setExtra] = useState<string[]>([]);
  const [url, setUrl] = useState('');
  const [urls, setUrls] = useState('');
  const [paste, setPaste] = useState('');
  const [email, setEmail] = useState('');
  const [verifyText, setVerifyText] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [sites, setSites] = useState<SiteResult[]>([]);
  const [reverse, setReverse] = useState<EmailResult | null>(null);
  const [history, setHistory] = useState<SiteResult[]>([]);

  useEffect(() => { try { setHistory(JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]')); } catch { setHistory([]); } }, []);
  const remember = (r: SiteResult) => setHistory(h => { const next = [r, ...h.filter(x => x.site !== r.site)].slice(0, 200); try { localStorage.setItem(HISTORY_KEY, JSON.stringify(next)); } catch { /* full */ } return next; });

  async function scanOne(target: string) {
    const r = await extractFromSite({ data: { url: target, mode, focus, extra, checkout } });
    remember(r);
    return r;
  }

  async function runScan(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    setBusy(true); setSites([]); setProgress(`Scanning ${url.trim()}…`);
    try { setSites([await scanOne(url.trim())]); } catch (err) { toast.error(err instanceof Error ? err.message : 'Could not scan that site'); }
    setProgress(''); setBusy(false);
  }

  async function runBulk(e: React.FormEvent) {
    e.preventDefault();
    const list = [...new Set(urls.split(/[\s,;]+/).map(u => u.trim()).filter(u => u.includes('.')))].slice(0, 200);
    if (!list.length) return;
    setBusy(true); setSites([]);
    const out: SiteResult[] = [];
    let next = 0;
    const worker = async () => {
      while (next < list.length) {
        const i = next++;
        setProgress(`Scanning ${Math.min(next, list.length)} of ${list.length}…`);
        try { out.push(await scanOne(list[i]!)); } catch { /* skip */ }
        setSites([...out]);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    setProgress(''); setBusy(false);
    toast.success(`Done: ${out.filter(s => s.emails.some(x => !x.noReply)).length} of ${list.length} stores have an email`);
  }

  async function runEmail(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim()) return;
    setBusy(true); setReverse(null);
    try { setReverse(await extractFromEmail({ data: { email: email.trim() } })); } catch (err) { toast.error(err instanceof Error ? err.message : 'Could not search that email'); }
    setBusy(false);
  }

  const pasted = (() => {
    if (!paste.trim()) return null;
    const emails = [...new Set(findEmails(paste).map(x => x.email))];
    return { emails, phones: findPhones(paste), socials: findSocials(paste) };
  })();

  const verified = verifyText.split(/[\s,;]+/).map(v => v.trim()).filter(v => v.includes('@')).slice(0, 2000).map(v => ({ email: v.toLowerCase(), issue: quickCheck(v) }));
  const ISSUE: Record<string, string> = { bad_syntax: 'invalid', typo_domain: 'typo in domain', disposable: 'disposable', placeholder: 'placeholder', role: 'role address (info@, support@): fine for stores' };

  const shown = tab === 'history' ? history : sites;
  const withEmail = shown.filter(s => s.emails.some(x => !x.noReply));

  const options = (
    <div className="row">
      <div className="opts"><small className="muted">Pages to scan:</small>
        {([['single', 'This page only'], ['quick', 'Quick (15 pages)'], ['deep', 'Deep (40 pages)']] as const).map(([v, l]) => <button type="button" key={v} className={mode === v ? 'on' : ''} onClick={() => setMode(v)}>{l}</button>)}
      </div>
      <div className="opts"><small className="muted">Focus on:</small>
        {([['all', 'Whole website'], ['contact', 'Contact pages only']] as const).map(([v, l]) => <button type="button" key={v} className={focus === v ? 'on' : ''} onClick={() => setFocus(v)}>{l}</button>)}
        <button type="button" className={checkout ? 'on' : ''} onClick={() => setCheckout(c => !c)}><ShoppingCart size={12} /> Add to cart + open checkout</button>
      </div>
      <div className="opts"><small className="muted">Always check:</small>
        {EXTRA_DEFAULTS.map(p => <button type="button" key={p} className={extra.includes(p) ? 'on' : ''} onClick={() => setExtra(x => (x.includes(p) ? x.filter(y => y !== p) : [...x, p]))}>{extra.includes(p) ? '✓ ' : '+ '}{p}</button>)}
      </div>
      <small className="muted">Contact, about, privacy and policy pages are always checked first. Deep mode also opens the checkout when no email is found.</small>
    </div>
  );

  return (
    <Shell title="Extractor" unread={data.stats['unread'] ?? 0}>
      <style>{css}</style>
      <div className="ex">
        <Heading eyebrow="FIND CONTACTS" title="Extractor" text="Find every email, phone, WhatsApp and social account a store publishes: contact and about pages, privacy, refund and terms policies, legal pages, and even the checkout." />
        <div className="tabs">
          {([['scan', 'Website scan'], ['bulk', 'Bulk scan'], ['paste', 'Paste content'], ['email', 'Websites from an email'], ['verify', 'Email verifier'], ['history', `History (${history.length})`]] as const).map(([v, l]) => <button key={v} className={tab === v ? 'on' : ''} onClick={() => setTab(v)}>{l}</button>)}
        </div>

        {tab === 'scan' && (
          <form className="card row" onSubmit={runScan}>
            <input type="text" value={url} onChange={e => setUrl(e.target.value)} placeholder="Store link, e.g. atmosclo.com (or paste a contact page link to scan just that page)" />
            {options}
            <button className="button" disabled={busy}><Globe size={16} /> {busy ? 'Scanning…' : 'Scan website'}</button>
            {progress && <small className="muted">{progress}</small>}
          </form>
        )}

        {tab === 'bulk' && (
          <form className="card row" onSubmit={runBulk}>
            <textarea rows={7} value={urls} onChange={e => setUrls(e.target.value)} placeholder={'One store link per line (up to 200)\njaderra.com\nhttps://atmosclo.com'} />
            {options}
            <button className="button" disabled={busy}><Globe size={16} /> {busy ? 'Scanning…' : 'Scan all'}</button>
            {progress && <small className="muted">{progress}</small>}
          </form>
        )}

        {tab === 'paste' && (
          <div className="card row">
            <textarea rows={8} value={paste} onChange={e => setPaste(e.target.value)} placeholder="Paste any text or page source: emails, phones and social links are pulled out instantly." />
            {pasted && (
              <div className="row">
                <div><strong>{pasted.emails.length} emails</strong> {pasted.emails.length > 0 && <button className="button secondary" onClick={() => copy(pasted.emails.join('\n'))}><Copy size={14} /> Copy</button>}<br />{pasted.emails.map(e => <div key={e}>{e}</div>)}</div>
                {pasted.phones.length > 0 && <div><strong>Phones:</strong> {pasted.phones.join(', ')}</div>}
                {Object.keys(pasted.socials).length > 0 && <div><strong>Socials:</strong> {Object.values(pasted.socials).join(' · ')}</div>}
              </div>
            )}
          </div>
        )}

        {tab === 'email' && (
          <form className="card row" onSubmit={runEmail}>
            <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="owner@gmail.com" />
            <button className="button" disabled={busy}><Mail size={16} /> {busy ? 'Searching the web…' : 'Find connected websites'}</button>
            <small className="muted">Every website found is opened and only marked “Confirmed” when the address is really on it.</small>
            {reverse && (reverse.sites.length === 0 ? <p className="muted">{reverse.note}</p> : reverse.sites.map(s => (
              <div key={s.site} className="card">
                {s.confirmed ? <CheckCircle2 size={15} /> : <CircleDashed size={15} />} <a href={s.site} target="_blank" rel="noreferrer"><strong>{s.store || s.site}</strong></a>
                <small className="muted"> {s.site} · {s.confirmed ? `confirmed on ${s.foundOn.join(', ')}` : `from ${s.source}, address not shown on the site`}</small>
                {s.otherEmails.length > 0 && <div><small className="muted">Other emails there: {s.otherEmails.join(', ')}</small></div>}
              </div>
            )))}
          </form>
        )}

        {tab === 'verify' && (
          <div className="card row">
            <textarea rows={7} value={verifyText} onChange={e => setVerifyText(e.target.value)} placeholder="Paste emails to clean (one per line)" />
            {verified.length > 0 && (
              <>
                <div className="opts"><strong>{verified.filter(v => !v.issue || v.issue === 'role').length} usable</strong><small className="muted">of {verified.length}</small>
                  <button className="button secondary" onClick={() => copy(verified.filter(v => !v.issue || v.issue === 'role').map(v => v.email).join('\n'), 'Usable emails copied')}><Copy size={14} /> Copy usable</button></div>
                <div style={{ maxHeight: 320, overflow: 'auto' }}>{verified.map(v => <div key={v.email}>{v.email} {v.issue && v.issue !== 'role' ? <span className="tag bad">{ISSUE[v.issue]}</span> : <span className="tag good">ok</span>}</div>)}</div>
                <small className="muted">Checks format, typos, throwaway and placeholder addresses. For a mailbox-level check, use “Deep verify” on a list.</small>
              </>
            )}
          </div>
        )}

        {(tab === 'scan' || tab === 'bulk' || tab === 'history') && shown.length > 0 && (
          <section className="panel" style={{ marginTop: 16 }}>
            <div className="opts" style={{ justifyContent: 'space-between' }}>
              <strong>{shown.length} store{shown.length === 1 ? '' : 's'} · {withEmail.length} with an email</strong>
              <span className="opts">
                {withEmail.length > 0 && <button className="button secondary" onClick={() => copy(withEmail.map(s => `${s.emails.find(x => !x.noReply)!.email},${s.store.replace(/,/g, ' ')},${s.site}`).join('\n'), 'Copied as email,store,website: paste it into a list')}><Copy size={14} /> Copy for a list</button>}
                <button className="button secondary" onClick={() => download('extracted-contacts.csv', toCsv(shown))}><Download size={14} /> CSV</button>
                {tab === 'history' && <button className="button secondary" onClick={() => { setHistory([]); localStorage.removeItem(HISTORY_KEY); }}><Trash2 size={14} /> Clear</button>}
              </span>
            </div>
            <div className="row" style={{ marginTop: 12 }}>
              {shown.map(s => (
                <div key={s.site + s.input} className="card">
                  <div className="opts">
                    <strong>{s.store || s.site}</strong>
                    <a href={s.site.startsWith('http') ? s.site : `https://${s.site}`} target="_blank" rel="noreferrer"><small>{s.site}</small></a>
                    {s.platform && <span className="tag">{s.platform}</span>}
                    <small className="muted">{s.pagesChecked} pages checked</small>
                  </div>
                  {s.emails.length === 0 ? <p className="muted" style={{ margin: '6px 0 0' }}>{s.note}</p> : (
                    <div style={{ marginTop: 8 }}>
                      {s.emails.slice(0, 10).map((x, i) => (
                        <div key={x.email} style={{ marginBottom: 6 }}>
                          <button className="link-button" onClick={() => copy(x.email)} title="Copy"><strong>{x.email}</strong></button>
                          {i === 0 && !x.noReply && <span className="tag good">best</span>}
                          {x.sameSite && <span className="tag">store’s domain</span>}
                          {x.noReply && <span className="tag bad">no-reply</span>}
                          <br /><small className="muted">found on {x.pages.slice(0, 4).join(', ')}{x.pages.some(p => /checkout/.test(p)) ? ' (checkout)' : ''}</small>
                        </div>
                      ))}
                      {s.note && <small className="muted">{s.note}</small>}
                    </div>
                  )}
                  {(s.phones.length > 0 || s.whatsapp.length > 0) && (
                    <p style={{ margin: '6px 0 0' }}>
                      {s.whatsapp.map(w => <span key={w} style={{ marginRight: 12 }}><MessageCircle size={13} /> WhatsApp {w}</span>)}
                      {s.phones.slice(0, 3).map(p => <span key={p} style={{ marginRight: 12 }}><Phone size={13} /> {p}</span>)}
                    </p>
                  )}
                  {Object.keys(s.socials).length > 0 && <div className="opts" style={{ marginTop: 6 }}>{Object.entries(s.socials).map(([name, link]) => <a key={name} href={link} target="_blank" rel="noreferrer"><small>{name}</small></a>)}</div>}
                </div>
              ))}
            </div>
          </section>
        )}

        {(tab === 'scan' || tab === 'bulk') && shown.length === 0 && !busy && (
          <p className="muted" style={{ marginTop: 16 }}><ScanSearch size={15} /> Results show the best email first, where it was found, plus phones, WhatsApp and social accounts. Export everything as CSV.</p>
        )}
      </div>
    </Shell>
  );
}
