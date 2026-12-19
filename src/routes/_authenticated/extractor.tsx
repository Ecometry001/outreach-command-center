import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { ScanSearch, Copy, Globe, Mail, Phone, MessageCircle, CheckCircle2, CircleDashed } from 'lucide-react';
import { toast } from 'sonner';
import { Shell } from '@/features/outreach/shell';
import { workspaceOptions, pageHead } from '@/features/outreach/data';
import { useWorkspace, Heading, Empty } from '@/features/outreach/ui';
import { extractFromSite, extractFromEmail } from '@/lib/extractor.functions';

export const Route = createFileRoute('/_authenticated/extractor')({
  head: () => pageHead('Extractor'),
  loader: ({ context }) => context.queryClient.ensureQueryData(workspaceOptions()),
  component: Page,
});

type SiteResult = Awaited<ReturnType<typeof extractFromSite>>;
type EmailResult = Awaited<ReturnType<typeof extractFromEmail>>;

const css = `.ex .muted{color:var(--muted-foreground)}.ex .link-button{background:none;border:0;padding:0;color:var(--foreground);cursor:pointer;font:inherit}.ex .link-button:hover{color:var(--primary)}.ex .mail-badge{display:inline-block;font-size:9px;border-radius:4px;padding:1px 6px;margin-left:6px;vertical-align:middle;background:var(--muted);color:var(--muted-foreground)}.ex .mail-badge.reply{background:var(--success-soft);color:var(--success)}.ex textarea{width:100%;resize:vertical;font:inherit;padding:10px;border-radius:8px;border:1px solid var(--border);background:var(--card);color:var(--foreground)}.ex .stat-card{padding:14px}`;

const copy = (text: string, what = 'Copied') => { void navigator.clipboard.writeText(text).then(() => toast.success(what)); };

function Page() {
  const data = useWorkspace();
  const [urls, setUrls] = useState('');
  const [email, setEmail] = useState('');
  const [siteBusy, setSiteBusy] = useState(false);
  const [emailBusy, setEmailBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [sites, setSites] = useState<SiteResult[]>([]);
  const [reverse, setReverse] = useState<EmailResult | null>(null);

  async function runSites(e: React.FormEvent) {
    e.preventDefault();
    const list = [...new Set(urls.split(/[\s,]+/).map(u => u.trim()).filter(u => u.includes('.')))].slice(0, 50);
    if (!list.length) return;
    setSiteBusy(true); setSites([]);
    const out: SiteResult[] = [];
    for (let i = 0; i < list.length; i++) {
      setProgress(`Checking ${i + 1} of ${list.length}: ${list[i]}`);
      try { out.push(await extractFromSite({ data: { url: list[i]! } })); }
      catch (err) { toast.error(err instanceof Error ? err.message : 'Could not check that site'); }
      setSites([...out]);
    }
    setProgress(''); setSiteBusy(false);
  }

  async function runEmail(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim()) return;
    setEmailBusy(true); setReverse(null);
    try { setReverse(await extractFromEmail({ data: { email: email.trim() } })); }
    catch (err) { toast.error(err instanceof Error ? err.message : 'Could not search that email'); }
    setEmailBusy(false);
  }

  const best = sites.map(s => s.emails.find(x => !x.noReply)?.email).filter(Boolean) as string[];

  return (
    <Shell title="Extractor" unread={data.stats['unread'] ?? 0}>
      <style>{css}</style>
      <div className="ex">
      <Heading eyebrow="FIND CONTACTS" title="Extractor" text="Paste store links to find every email, phone, WhatsApp and social account they publish: contact page, privacy and refund policies, legal pages and more. Or paste an email to find the websites connected to it." />

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
        <section className="panel">
          <form onSubmit={runSites} style={{ display: 'grid', gap: 10 }}>
            <label className="form-field">Store links (one per line, up to 50)
              <textarea rows={5} value={urls} onChange={e => setUrls(e.target.value)} placeholder={'jaderra.com\nhttps://atmosclo.com'} />
            </label>
            <button className="button" disabled={siteBusy}><Globe size={16} /> {siteBusy ? 'Searching…' : 'Find contact details'}</button>
            {progress && <small className="muted">{progress}</small>}
          </form>
        </section>
        <section className="panel">
          <form onSubmit={runEmail} style={{ display: 'grid', gap: 10 }}>
            <label className="form-field">Email address
              <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="owner@gmail.com" />
            </label>
            <button className="button" disabled={emailBusy}><Mail size={16} /> {emailBusy ? 'Searching the web…' : 'Find connected websites'}</button>
            <small className="muted">Every website found is opened and only marked “Confirmed” when the address is really on it.</small>
          </form>
        </section>
      </div>

      {reverse && (
        <section className="panel" style={{ marginTop: 16 }}>
          <h3 style={{ marginTop: 0 }}>Websites connected to {reverse.email}</h3>
          {reverse.sites.length === 0 ? <p className="muted">{reverse.note}</p> : (
            <div style={{ display: 'grid', gap: 10 }}>
              {reverse.sites.map(s => (
                <div key={s.site} className="stat-card" style={{ display: 'block' }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    {s.confirmed ? <CheckCircle2 size={16} color="var(--primary)" /> : <CircleDashed size={16} />}
                    <a href={s.site} target="_blank" rel="noreferrer"><strong>{s.store || s.site}</strong></a>
                    <small className="muted">{s.site} · {s.confirmed ? `Confirmed on ${s.foundOn.join(', ')}` : `Not shown on the site (from ${s.source})`}</small>
                  </div>
                  {s.otherEmails.length > 0 && <small className="muted">Other emails on this site: {s.otherEmails.join(', ')}</small>}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {sites.length > 0 && (
        <section className="panel" style={{ marginTop: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0 }}>{sites.length} store{sites.length === 1 ? '' : 's'} checked · {best.length} with an email</h3>
            {best.length > 0 && <button className="button secondary" onClick={() => copy(sites.filter(s => s.emails.some(x => !x.noReply)).map(s => `${s.emails.find(x => !x.noReply)!.email},${s.store.replace(/,/g, ' ')},${s.site}`).join('\n'), 'Copied as email,store,website — paste it into a list')}><Copy size={15} /> Copy best emails (for a list)</button>}
          </div>
          <div style={{ display: 'grid', gap: 12, marginTop: 12 }}>
            {sites.map(s => (
              <div key={s.input} className="stat-card" style={{ display: 'block' }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                  <strong>{s.store || s.site}</strong>
                  <a href={s.site.startsWith('http') ? s.site : `https://${s.site}`} target="_blank" rel="noreferrer"><small>{s.site}</small></a>
                  {s.platform && <small className="mail-badge">{s.platform}</small>}
                  <small className="muted">{s.pagesChecked} pages checked</small>
                </div>
                {s.emails.length === 0 ? <p className="muted" style={{ margin: '6px 0 0' }}>{s.note}</p> : (
                  <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
                    {s.emails.slice(0, 8).map((x, i) => (
                      <li key={x.email} style={{ marginBottom: 4 }}>
                        <button className="link-button" onClick={() => copy(x.email)} title="Copy"><strong>{x.email}</strong></button>
                        {i === 0 && !x.noReply && <small className="mail-badge reply" style={{ marginLeft: 6 }}>best</small>}
                        {x.noReply && <small className="muted"> · no-reply, don’t use</small>}
                        <br /><small className="muted">found on {x.pages.slice(0, 4).join(', ')}{x.sameSite ? ' · matches the store’s domain' : ''}</small>
                      </li>
                    ))}
                  </ul>
                )}
                {(s.phones.length > 0 || s.whatsapp.length > 0) && (
                  <p style={{ margin: '6px 0 0' }}>
                    {s.whatsapp.map(w => <span key={w} style={{ marginRight: 12 }}><MessageCircle size={14} /> WhatsApp {w}</span>)}
                    {s.phones.slice(0, 3).map(p => <span key={p} style={{ marginRight: 12 }}><Phone size={14} /> {p}</span>)}
                  </p>
                )}
                {Object.keys(s.socials).length > 0 && (
                  <p style={{ margin: '6px 0 0', display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    {Object.entries(s.socials).map(([name, url]) => <a key={name} href={url} target="_blank" rel="noreferrer"><small>{name}</small></a>)}
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {sites.length === 0 && !reverse && !siteBusy && !emailBusy && (
        <section className="panel" style={{ marginTop: 16 }}>
          <Empty icon={<ScanSearch size={24} />} title="Nothing checked yet" text="Paste one or more store links above. Results show the best email first, where it was found, and any phone, WhatsApp and social accounts." />
        </section>
      )}
      </div>
    </Shell>
  );
}
