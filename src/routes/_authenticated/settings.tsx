import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { RefreshCw, LogOut, Bell, Sparkles, Ban, FileText, Trash2, Plus, Pencil, CalendarClock } from 'lucide-react';
import { Shell } from '@/features/outreach/shell';
import { workspaceOptions, pageHead } from '@/features/outreach/data';
import { useWorkspace, useAction, Heading, Modal, when } from '@/features/outreach/ui';
import { runEngineNow } from '@/lib/outreach.functions';
import { getSettings, saveSettings, testAlert, addSuppressions, removeSuppression, saveTemplate, deleteTemplate } from '@/lib/growth.functions';
import { supabase } from '@/integrations/supabase/client';
import { settingsOptions } from '@/features/outreach/growth-data';
import { getVerifierKey, saveVerifierKey } from '@/lib/verify.functions';
import { getScraperKey, saveScraperKey } from '@/lib/extractor.functions';

export const Route = createFileRoute('/_authenticated/settings')({
  head: () => pageHead('Settings'),
  loader: ({ context }) => Promise.all([context.queryClient.ensureQueryData(workspaceOptions()), context.queryClient.ensureQueryData(settingsOptions())]),
  component: Page,
});

type Template = Awaited<ReturnType<typeof getSettings>>['templates'][number];

function Page() {
  const data = useWorkspace();
  const extra = useSuspenseQuery(settingsOptions()).data;
  const { run, busy } = useAction();
  const query = useQueryClient();
  const navigate = useNavigate();
  const [s, setS] = useState(extra.settings);
  const [dnc, setDnc] = useState('');
  const [template, setTemplate] = useState<Template | 'new' | null>(null);
  const set = (k: keyof typeof s) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setS({ ...s, [k]: e.target.value });

  return (
    <Shell title="Settings" unread={data.stats['unread'] ?? 0}>
      <Heading eyebrow="WORKSPACE" title="Settings" text="Teach the AI about your offer, get instant alerts, and manage your do-not-contact list and templates." />

      <form onSubmit={async e => { e.preventDefault(); await run(() => saveSettings({ data: s }), 'Settings saved'); }}>
        <section className="panel content-panel" style={{ marginBottom: 20 }}>
          <div className="field-heading"><Sparkles size={15} /> Your offer (used by the AI)</div>
          <label className="form-field">What you sell and to whom<textarea rows={4} value={s.offer} onChange={set('offer')} placeholder="e.g. I redesign Shopify stores for small fashion brands so they load fast on mobile and convert better. Past work: …" /><small>The AI uses this to write first lines, sequences and reply drafts that sound like you.</small></label>
          <div className="field-heading"><CalendarClock size={15} /> Booking link</div>
          <label className="form-field">Calendar link for calls<input value={s.booking_link} onChange={set('booking_link')} placeholder="https://calendly.com/yourname/15min" /><small>AI reply drafts offer this link when a lead is ready to talk. It is never added to first emails.</small></label>

          <div className="field-heading"><Sparkles size={15} /> Backup AI key (free)</div>
          <label className="form-field">Google AI key<input value={s.ai_api_key ?? ''} onChange={set('ai_api_key')} placeholder="AIza…" autoComplete="off" /><small>When your Lovable AI allowance runs out, AI sorting, follow-up drafts and first lines switch to this key automatically, and back again when Lovable renews. Get one free at aistudio.google.com/apikey (sign in with Google → Create API key), then paste it here and Save.</small></label>
          <VerifierKey />
          <ScraperKey />

          <div className="field-heading"><Bell size={15} /> Instant alerts for interested replies</div>
          <label className="form-field">Send alerts to this email<input type="email" value={s.alert_email} onChange={set('alert_email')} placeholder="you@gmail.com" /><small>Sent from one of your connected inboxes when the AI marks a reply as Interested or a Question.</small></label>
          <div className="form-grid">
            <label className="form-field">Telegram bot token (optional)<input value={s.telegram_token} onChange={set('telegram_token')} placeholder="123456:ABC-DEF…" autoComplete="off" /></label>
            <label className="form-field">Telegram chat ID<input value={s.telegram_chat_id} onChange={set('telegram_chat_id')} placeholder="123456789" /></label>
          </div>
          <p className="variable-help">For Telegram: message @BotFather → /newbot → copy the token. Then message your new bot once and get your chat ID from @userinfobot.</p>
          <div className="toolbar" style={{ justifyContent: 'flex-start' }}>
            <button className="button primary" disabled={busy}>Save settings</button>
            <button type="button" className="button secondary" disabled={busy} onClick={async () => { await run(() => saveSettings({ data: s })); await run(() => testAlert(), r => `Test alert sent (${r.sent.join(', ')})`); }}><Bell size={14} />Send test alert</button>
          </div>
        </section>
      </form>

      <section className="panel content-panel" style={{ marginBottom: 20 }}>
        <div className="field-heading"><Ban size={15} /> Do-not-contact list</div>
        <p className="variable-help">Nobody here is ever emailed by any campaign. Add emails or whole domains (like @brand.com). People who reply “unsubscribe / stop / remove me” are added automatically.</p>
        <label className="form-field">Add emails or @domains (one per line or comma separated)<textarea rows={3} value={dnc} onChange={e => setDnc(e.target.value)} placeholder={'someone@store.com\n@competitor.com'} /></label>
        <button className="button secondary" disabled={busy || !dnc.trim()} onClick={async () => { const r = await run(() => addSuppressions({ data: { values: dnc.split(/[\s,;]+/), reason: 'added manually' } }), r => `${r.added} added to do-not-contact`); if (r) setDnc(''); }}><Plus size={14} />Add</button>
        <div className="table-wrap" style={{ marginTop: 14, maxHeight: 280 }}>
          <table><thead><tr><th>Email / domain</th><th>Reason</th><th>Added</th><th /></tr></thead>
            <tbody>{extra.suppressions.map(x => <tr key={x.id}><td>{x.value}</td><td>{x.reason}</td><td>{when(x.created_at)}</td><td><button className="icon-button" aria-label="Remove" onClick={() => run(() => removeSuppression({ data: { id: x.id } }), 'Removed')}><Trash2 size={13} /></button></td></tr>)}
              {!extra.suppressions.length && <tr><td colSpan={4} className="variable-help">The list is empty.</td></tr>}</tbody></table>
        </div>
      </section>

      <section className="panel content-panel" style={{ marginBottom: 20 }}>
        <div className="step-heading"><div className="field-heading" style={{ margin: 0 }}><FileText size={15} /> Templates & snippets</div><button className="button secondary" onClick={() => setTemplate('new')}><Plus size={14} />New template</button></div>
        <p className="variable-help">Save emails and reply snippets you use often, then insert them in campaigns and replies with one tap.</p>
        {extra.templates.map(t => (
          <div className="list-item" key={t.id} style={{ padding: '12px 0' }}>
            <div><h3>{t.name}</h3><p>{t.subject || t.body.slice(0, 70)}</p></div>
            <button className="icon-button" aria-label="Edit" onClick={() => setTemplate(t)}><Pencil size={14} /></button>
            <button className="icon-button" aria-label="Delete" onClick={() => { if (confirm(`Delete “${t.name}”?`)) run(() => deleteTemplate({ data: { id: t.id } }), 'Template deleted'); }}><Trash2 size={14} /></button>
          </div>
        ))}
        {!extra.templates.length && <p className="variable-help">No templates yet.</p>}
      </section>

      <section className="panel content-panel">
        <div className="settings-row"><div><strong>Run now</strong><p>Send anything that is due and check all inboxes for replies right away. (This also runs automatically every few seconds.)</p></div>
          <button className="button primary" disabled={busy} onClick={() => run(() => runEngineNow(), r => [...r.sent, ...r.replies].join(' · ') || 'Nothing due right now.')}><RefreshCw size={15} />{busy ? 'Working…' : 'Run now'}</button></div>
        <div className="settings-row"><div><strong>Sign out</strong><p>You are the only owner of this workspace.</p></div>
          <button className="button secondary" onClick={async () => { query.clear(); await supabase.auth.signOut(); await navigate({ to: '/auth', replace: true }); }}><LogOut size={15} />Sign out</button></div>
      </section>

      {template && <TemplateForm template={template === 'new' ? null : template} onClose={() => setTemplate(null)} />}
    </Shell>
  );
}

function TemplateForm({ template, onClose }: { template: Template | null; onClose: () => void }) {
  const { run, busy } = useAction();
  const [f, setF] = useState({ name: template?.name ?? '', subject: template?.subject ?? '', body: template?.body ?? '' });
  return (
    <Modal title={template ? 'Edit template' : 'New template'} onClose={onClose}>
      <form onSubmit={async e => { e.preventDefault(); const r = await run(() => saveTemplate({ data: { ...f, ...(template ? { id: template.id } : {}) } }), 'Template saved'); if (r) onClose(); }}>
        <label className="form-field">Name<input required value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="e.g. Pricing reply" /></label>
        <label className="form-field">Subject (optional)<input value={f.subject} onChange={e => setF({ ...f, subject: e.target.value })} /></label>
        <label className="form-field">Text<textarea required rows={8} value={f.body} onChange={e => setF({ ...f, body: e.target.value })} /></label>
        <div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>Cancel</button><button className="button primary" disabled={busy}>Save</button></div>
      </form>
    </Modal>
  );
}

/** Optional ScraperAPI key: lets the Extractor and the scanner read stores that block cloud servers (most Shopify stores). */
function ScraperKey() {
  const { run, busy } = useAction();
  const [key, setKey] = useState<string | null>(null);
  useEffect(() => { getScraperKey().then(r => setKey(r.key)).catch(() => setKey('')); }, []);
  return (
    <div className="form-field">Scraping key for the Extractor (ScraperAPI)
      <div style={{ display: 'flex', gap: 6 }}>
        <input value={key ?? ''} onChange={e => setKey(e.target.value)} placeholder={key === null ? 'Loading…' : 'Paste your ScraperAPI key'} autoComplete="off" style={{ flex: 1 }} />
        <button type="button" className="button secondary" disabled={busy || key === null} onClick={() => run(() => saveScraperKey({ data: { key: key ?? '' } }), r => r.left === null ? 'Key removed' : `Key works: ${r.left.toLocaleString()} requests left`)}>Save key</button>
      </div>
      <small>Shopify blocks most cloud servers, so without this many stores come back “blocked”. With it, blocked pages are read through ScraperAPI. Sign up free at scraperapi.com (5,000 free requests), copy the API key from the dashboard and paste it here.</small>
    </div>
  );
}

/** Optional MillionVerifier key for mailbox-level checks (saved on its own, so the main form is unchanged). */
function VerifierKey() {
  const { run, busy } = useAction();
  const [key, setKey] = useState<string | null>(null);
  useEffect(() => { getVerifierKey().then(r => setKey(r.key)).catch(() => setKey('')); }, []);
  return (
    <div className="form-field">Mailbox checker key (MillionVerifier, optional)
      <div style={{ display: 'flex', gap: 6 }}>
        <input value={key ?? ''} onChange={e => setKey(e.target.value)} placeholder={key === null ? 'Loading…' : 'Paste your API key'} autoComplete="off" style={{ flex: 1 }} />
        <button type="button" className="button secondary" disabled={busy || key === null} onClick={() => run(() => saveVerifierKey({ data: { key: key ?? '' } }), r => r.credits === null ? 'Key removed' : `Key works — ${r.credits.toLocaleString()} checks left`)}>Save key</button>
      </div>
      <small>Makes “Deep verify emails” ask each recipient’s mail server whether that exact mailbox exists, and flags catch-all domains — the deepest check there is. Without it, verification still checks format, typos, dead domains, closed stores and past bounces for free. Get a key at millionverifier.com (100 free checks, then paid credits) → API page → copy it here.</small>
    </div>
  );
}
