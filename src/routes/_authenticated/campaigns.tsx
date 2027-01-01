import { createFileRoute, Link } from '@tanstack/react-router';
import { useState } from 'react';
import { Send, Plus, Pencil, Trash2, Play, Pause, Eye, Sparkles, BarChart3, Wand2, Copy } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { aiWriteSequence, aiImproveEmail, getInsights } from '@/lib/growth.functions';
import { settingsOptions } from '@/features/outreach/growth-data';
import { Shell } from '@/features/outreach/shell';
import { workspaceOptions, pageHead } from '@/features/outreach/data';
import { useWorkspace, useAction, Modal, Heading, Empty } from '@/features/outreach/ui';
import { saveCampaign, campaignState, type Workspace } from '@/lib/outreach.functions';
import { deleteCampaign } from '@/lib/campaign-delete.functions';
import { personalize, spamCheck } from '@/lib/outreach-rules';
import { SEND_LIMITS } from '@/lib/send-guard';

export const Route = createFileRoute('/_authenticated/campaigns')({
  head: () => pageHead('Campaigns'),
  loader: ({ context }) => context.queryClient.ensureQueryData(workspaceOptions()),
  component: Page,
});

type Version = { subject: string; body: string };
type Campaign = Workspace['campaigns'][number] & { ab_auto_winner?: boolean; skip_contacted?: boolean; campaign_steps: { position: number; wait_days: number; subject: string; body: string; variants?: Version[] }[]; campaign_lists: { list_id: string }[]; campaign_inboxes: { inbox_id: string }[]; sent_emails: { count: number }[]; replies: { count: number }[]; send_target?: number | null; duration_minutes?: number; interval_seconds?: number };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// Big campaigns are cleared in slices on the server, so keep asking until it says the campaign is gone.
async function removeCampaign(id: string) {
  for (let i = 0; i < 300; i++) if ((await deleteCampaign({ data: { id } })).done) return;
  throw new Error('Still deleting a very large campaign. Press Delete again to keep going.');
}

function Page() {
  const data = useWorkspace();
  const { run, busy } = useAction();
  const [editing, setEditing] = useState<Campaign | 'new' | null>(null);
  const [insights, setInsights] = useState<Campaign | null>(null);
  const campaigns = data.campaigns as unknown as Campaign[];

  return (
    <Shell title="Campaigns" unread={data.stats['unread'] ?? 0}>
      <Heading eyebrow="SEQUENCES" title="Your campaigns" text="A first email plus automatic follow-ups in the same thread. Follow-ups stop the moment someone replies." action={<button className="button primary" onClick={() => setEditing('new')}><Plus size={17} />New campaign</button>} />
      {campaigns.length === 0 ? (
        <section className="panel"><Empty icon={<Send size={24} />} title="No campaigns yet" text={data.inboxes.length ? 'Create your first campaign and write your sequence.' : 'Connect an inbox and add a list first, then create a campaign.'} action={data.inboxes.length ? <button className="button primary" onClick={() => setEditing('new')}><Plus size={15} />New campaign</button> : <Link className="button primary" to="/inboxes">Connect an inbox</Link>} /></section>
      ) : (
        <div className="record-grid">
          {campaigns.map(c => {
            const sent = c.sent_emails?.[0]?.count ?? 0, replies = c.replies?.[0]?.count ?? 0;
            return (
              <section className="panel record-card" key={c.id}>
                <div className="record-card-header"><span className="stat-icon violet"><Send size={17} /></span><div><h3>{c.name}</h3><p>{c.campaign_steps.length} steps · {c.campaign_inboxes.length} inboxes · {c.send_target ? `${c.send_target} emails` : 'all contacts'} in {fmtMinutes(c.duration_minutes ?? 60)}</p></div><span className={`status ${c.state === 'active' ? 'active' : ''}`}>{c.state}</span></div>
                <div className="record-card-body"><span>Sent <strong>{sent}</strong></span><span>Replies <strong>{replies}</strong></span><span>Reply rate <strong>{sent ? ((replies / sent) * 100).toFixed(1) : '0'}%</strong></span></div>
                <div className="record-actions">
                  {c.state === 'active' ? <button className="button secondary" disabled={busy} onClick={() => run(() => campaignState({ data: { id: c.id, state: 'paused' } }), 'Campaign paused')}><Pause size={14} />Pause</button>
                    : c.state !== 'completed' && <button className="button primary" disabled={busy} onClick={() => run(() => campaignState({ data: { id: c.id, state: 'active' } }), 'Campaign launched — emails go out during your sending window')}><Play size={14} />{c.state === 'paused' ? 'Resume' : 'Launch'}</button>}
                  <button className="icon-button" aria-label="Insights" onClick={() => setInsights(c)}><BarChart3 size={15} /></button>
                  <button className="icon-button" aria-label={c.state === 'draft' ? 'Edit' : 'View'} onClick={() => setEditing(c)}>{c.state === 'draft' ? <Pencil size={15} /> : <Eye size={15} />}</button>
                  <button className="icon-button" aria-label="Delete" disabled={busy} onClick={() => { if (confirm(`Delete “${c.name}”? Sent history stays.`)) run(() => removeCampaign(c.id), 'Campaign deleted'); }}><Trash2 size={15} /></button>
                </div>
              </section>
            );
          })}
        </div>
      )}
      {insights && <Insights campaign={insights} onClose={() => setInsights(null)} />}
      {editing && <CampaignForm campaign={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </Shell>
  );
}

function CampaignForm({ campaign, onClose }: { campaign: Campaign | null; onClose: () => void }) {
  const data = useWorkspace();
  const { run, busy } = useAction();
  const readOnly = !!campaign && campaign.state !== 'draft';
  const [f, setF] = useState({
    name: campaign?.name ?? '',
    list_ids: campaign?.campaign_lists.map(l => l.list_id) ?? [],
    inbox_ids: campaign?.campaign_inboxes.map(i => i.inbox_id) ?? data.inboxes.filter(i => i.status === 'connected').map(i => i.id),
    timezone: campaign?.timezone ?? 'Africa/Lagos',
    days: campaign?.days ?? [0, 1, 2, 3, 4, 5, 6],
    start_hour: campaign?.start_hour ?? 0,
    end_hour: campaign?.end_hour ?? 24,
    min_gap: 1,
    max_gap: 1,
    send_target: campaign?.send_target ?? null as number | null,
    duration_minutes: campaign?.duration_minutes ?? 60,
    ab_auto_winner: campaign?.ab_auto_winner ?? true,
    skip_contacted: campaign?.skip_contacted ?? true,
    steps: (campaign?.campaign_steps.length ? [...campaign.campaign_steps].sort((a, b) => a.position - b.position).map(s => ({ wait_days: s.wait_days, subject: s.subject, body: s.body, variants: (s.variants ?? []) as Version[] }))
      : [{ wait_days: 0, subject: 'Quick question about {{company|your store}}', body: '{Hi|Hey} {{first_name|there}},\n\n', variants: [] as Version[] }, { wait_days: 3, subject: 'follow-up', body: 'Hi {{first_name|there}}, just bumping this up in case it got buried.\n', variants: [] as Version[] }]),
  });
  const toggle = <K extends 'list_ids' | 'inbox_ids' | 'days'>(key: K, value: (typeof f)[K][number]) => setF({ ...f, [key]: (f[key] as unknown[]).includes(value) ? (f[key] as unknown[]).filter(v => v !== value) : [...(f[key] as unknown[]), value] });
  const setStep = (i: number, patch: Partial<(typeof f.steps)[number]>) => setF({ ...f, steps: f.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const sample = data.contacts.find(c => f.list_ids.includes(c.list_id)) ?? data.contacts[0];
  const fields = sample ? { ...(sample.custom_fields as Record<string, unknown>), email: sample.email, first_name: sample.first_name, last_name: sample.last_name, company: sample.company, website: sample.website } : {};
  const [preview, setPreview] = useState<number | null>(null);
  const [writer, setWriter] = useState(false);
  const [improving, setImproving] = useState<number | null>(null);
  const templates = useQuery(settingsOptions()).data?.templates ?? [];
  async function improve(i: number) {
    const step = f.steps[i]!;
    setImproving(i);
    const r = await run(() => aiImproveEmail({ data: { subject: step.subject, body: step.body } }), 'Rewritten by AI — review it before saving');
    if (r) setStep(i, { subject: i === 0 ? r.subject || step.subject : step.subject, body: r.body || step.body });
    setImproving(null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = await run(() => saveCampaign({ data: { ...f, ...(campaign ? { id: campaign.id } : {}) } }), 'Campaign saved as draft. Tap Launch when ready.');
    if (r) onClose();
  }

  return (
    <Modal title={readOnly ? campaign!.name : campaign ? 'Edit campaign' : 'New campaign'} onClose={onClose} wide>
      {readOnly && <div className="notice">This campaign has started, so it can’t be edited. Pause it to stop sending, or create a new one.</div>}
      <form onSubmit={submit}><fieldset disabled={readOnly} style={{ border: 0, padding: 0, margin: 0 }}>
        <label className="form-field">Campaign name<input required value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="e.g. Shopify redesign – batch 1" /></label>

        <div className="field-heading">Send to these lists</div>
        <div className="check-group">{data.lists.length ? data.lists.map(l => <label key={l.id}><input type="checkbox" checked={f.list_ids.includes(l.id)} onChange={() => toggle('list_ids', l.id)} />{l.name}</label>) : <p className="variable-help">Create a list first.</p>}</div>

        <div className="field-heading">Send from these inboxes (rotates between them)</div>
        <div className="check-group">{data.inboxes.length ? data.inboxes.map(i => <label key={i.id}><input type="checkbox" checked={f.inbox_ids.includes(i.id)} onChange={() => toggle('inbox_ids', i.id)} />{i.email}{i.status !== 'connected' && ' (not connected)'}</label>) : <p className="variable-help">Add an inbox first.</p>}</div>

        <SpeedPlanner f={f} setF={setF} />

        <details style={{ margin: '8px 0 14px' }}>
          <summary className="variable-help" style={{ cursor: 'pointer' }}>Advanced: only send on certain days or hours (default: any time)</summary>
          <div className="check-group" style={{ marginTop: 12 }}>{DAYS.map((d, i) => <label key={d}><input type="checkbox" checked={f.days.includes(i)} onChange={() => toggle('days', i)} />{d}</label>)}</div>
          <div className="form-grid">
            <label className="form-field">From hour (0–23)<input type="number" min={0} max={23} value={f.start_hour} onChange={e => setF({ ...f, start_hour: Number(e.target.value) })} /></label>
            <label className="form-field">To hour (1–24)<input type="number" min={1} max={24} value={f.end_hour} onChange={e => setF({ ...f, end_hour: Number(e.target.value) })} /></label>
          </div>
          <label className="form-field">Timezone<input value={f.timezone} onChange={e => setF({ ...f, timezone: e.target.value })} /><small>For example Africa/Lagos, America/New_York, Europe/London.</small></label>
        </details>

        <label className="toggle" style={{ display: 'flex', marginBottom: 8 }}><input type="checkbox" checked={f.skip_contacted} onChange={e => setF({ ...f, skip_contacted: e.target.checked })} />Skip anyone already emailed by another campaign (no double pitches)</label>
        <label className="toggle" style={{ display: 'flex', marginBottom: 14 }}><input type="checkbox" checked={f.ab_auto_winner} onChange={e => setF({ ...f, ab_auto_winner: e.target.checked })} />A/B testing: automatically send more of the version that gets more replies</label>

        <div className="step-heading"><div className="field-heading" style={{ margin: 0 }}>Sequence</div><button type="button" className="button secondary" onClick={() => setWriter(true)}><Sparkles size={14} />Write with AI</button></div>
        <p className="variable-help">Variables: {'{{first_name}}'}, {'{{last_name}}'}, {'{{company}}'}, {'{{website}}'}, any CSV column, with a fallback like {'{{first_name|there}}'}. Spin text with {'{Hi|Hello|Hey}'}. Follow-ups are sent as replies in the same thread.</p>
        {f.steps.map((s, i) => (
          <div className="sequence-step" key={i}>
            <div className="step-heading"><strong>{i === 0 ? 'Email 1' : `Follow-up ${i}`}</strong>
              <span style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="icon-button" disabled={improving !== null} onClick={() => improve(i)} aria-label="Improve with AI" title="Improve with AI"><Wand2 size={14} /></button>
                <button type="button" className="icon-button" onClick={() => setStep(i, { variants: [...s.variants, { subject: s.subject, body: s.body }].slice(0, 4) })} aria-label="Add A/B version" title="Add A/B version"><Copy size={14} /></button>
                <button type="button" className="icon-button" onClick={() => setPreview(preview === i ? null : i)} aria-label="Preview"><Eye size={14} /></button>
                {i > 0 && <button type="button" className="icon-button" aria-label="Remove step" onClick={() => setF({ ...f, steps: f.steps.filter((_, j) => j !== i) })}><Trash2 size={14} /></button>}
              </span>
            </div>
            {i > 0 && <label className="form-field">Wait (days after previous email)<input type="number" min={0} max={365} value={s.wait_days} onChange={e => setStep(i, { wait_days: Number(e.target.value) })} /></label>}
            {i === 0 ? <label className="form-field">Subject<input required value={s.subject} onChange={e => setStep(i, { subject: e.target.value })} /></label>
              : <input type="hidden" value={s.subject} />}
            <label className="form-field">{s.variants.length ? 'Version A — message' : 'Message'}<textarea required rows={7} value={s.body} onChange={e => setStep(i, { body: e.target.value })} /></label>
            {improving === i && <p className="variable-help">AI is rewriting this email…</p>}
            {templates.length > 0 && <select className="search-input" style={{ maxWidth: 240, marginBottom: 10 }} value="" onChange={e => { const t = templates.find(x => x.id === e.target.value); if (t) setStep(i, { body: t.body, ...(i === 0 && t.subject ? { subject: t.subject } : {}) }); }}><option value="">Use a template…</option>{templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}
            {s.variants.map((v, k) => (
              <div key={k} className="preview-box" style={{ marginBottom: 10 }}>
                <div className="step-heading" style={{ marginBottom: 6 }}><strong>Version {String.fromCharCode(66 + k)}</strong><button type="button" className="icon-button" aria-label="Remove version" onClick={() => setStep(i, { variants: s.variants.filter((_, j) => j !== k) })}><Trash2 size={13} /></button></div>
                {i === 0 && <label className="form-field">Subject<input required value={v.subject} onChange={e => setStep(i, { variants: s.variants.map((x, j) => j === k ? { ...x, subject: e.target.value } : x) })} /></label>}
                <label className="form-field">Message<textarea required rows={5} value={v.body} onChange={e => setStep(i, { variants: s.variants.map((x, j) => j === k ? { ...x, body: e.target.value } : x) })} /></label>
              </div>
            ))}
            {preview === i && <div className="preview-box"><strong>{i === 0 ? personalize(s.subject, fields) : `Re: ${personalize(f.steps[0]?.subject ?? '', fields)}`}</strong>{'\n\n'}{personalize(s.body, fields)}{!sample && '\n\n(Add contacts to preview with real data.)'}{'\n\n'}<span className="variable-help">Inbox score {spamCheck(i === 0 ? s.subject : f.steps[0]?.subject ?? '', s.body).score}/10{spamCheck(i === 0 ? s.subject : f.steps[0]?.subject ?? '', s.body).warnings.map(w => `\n• ${w}`).join('')}</span></div>}
          </div>
        ))}
        <button type="button" className="button secondary" onClick={() => setF({ ...f, steps: [...f.steps, { wait_days: 3, subject: 'follow-up', body: '', variants: [] }] })}><Plus size={14} />Add follow-up</button>
      </fieldset>
        {writer && <AiWriter onClose={() => setWriter(false)} onDone={steps => { setF({ ...f, steps: steps.map(x => ({ ...x, variants: [] })) }); setWriter(false); }} />}
        <div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>{readOnly ? 'Close' : 'Cancel'}</button>{!readOnly && <button className="button primary" disabled={busy || !f.list_ids.length || !f.inbox_ids.length || !f.days.length}>{busy ? 'Saving…' : 'Save campaign'}</button>}</div>
      </form>
    </Modal>
  );
}

const fmtMinutes = (m: number) => (m < 60 ? `${m} min` : m % 60 === 0 ? `${m / 60} h` : `${Math.floor(m / 60)} h ${m % 60} min`);

type SpeedForm = { list_ids: string[]; inbox_ids: string[]; send_target: number | null; duration_minutes: number };
function SpeedPlanner<T extends SpeedForm>({ f, setF }: { f: T; setF: (v: T) => void }) {
  const data = useWorkspace();
  const [unit, setUnit] = useState<'minutes' | 'hours'>(f.duration_minutes % 60 === 0 && f.duration_minutes >= 60 ? 'hours' : 'minutes');
  const available = data.lists.filter(l => f.list_ids.includes(l.id)).reduce((n, l) => n + ((l as unknown as { contacts?: { count: number }[] }).contacts?.[0]?.count ?? 0), 0);
  const inboxes = data.inboxes.filter(i => f.inbox_ids.includes(i.id));
  const n = Math.max(1, inboxes.length);
  const total = Math.min(f.send_target ?? available, available || (f.send_target ?? 0));
  const perInbox = Math.ceil(total / n);
  const rawInterval = total ? (f.duration_minutes * 60 * n) / total : 0;
  const interval = Math.max(SEND_LIMITS.minIntervalSeconds, rawInterval);
  const gap = interval / n;
  const finish = total ? (perInbox * interval) / 60 : 0;
  const lowestLimit = inboxes.length ? Math.min(...inboxes.map(i => i.daily_limit)) : 0;
  const shown = unit === 'hours' ? f.duration_minutes / 60 : f.duration_minutes;
  const warnings: string[] = [];
  if (rawInterval && rawInterval < SEND_LIMITS.minIntervalSeconds) warnings.push(`To keep every Gmail safe, each inbox sends at most ${SEND_LIMITS.perHour} emails an hour, so this will take about ${fmtMinutes(Math.ceil(finish))}. Add more inboxes to go faster.`);
  if (lowestLimit && perInbox > lowestLimit) warnings.push(`Each inbox would send ${perInbox}, but an inbox’s daily limit is ${lowestLimit}. The rest continues tomorrow — raise the limit on the Inboxes page or add inboxes.`);
  if (perInbox > 500) warnings.push('Gmail allows about 500 emails per account per day. Add more inboxes for this volume.');
  if (perInbox > 100) warnings.push('Sending 100+ cold emails a day from one Gmail risks the account being limited or locked. More inboxes = safer.');
  return <>
    <div className="field-heading">How many and how fast</div>
    <div className="form-grid">
      <label className="form-field">Emails to send<input type="number" min={1} value={f.send_target ?? ''} placeholder={`All ${available} contacts`} onChange={e => setF({ ...f, send_target: e.target.value ? Number(e.target.value) : null })} /><small>Leave empty to send to everyone in the selected lists.</small></label>
      <label className="form-field">Spread over
        <span style={{ display: 'flex', gap: 8 }}>
          <input type="number" min={1} value={shown} onChange={e => setF({ ...f, duration_minutes: Math.max(1, Math.round(Number(e.target.value || 1) * (unit === 'hours' ? 60 : 1))) })} />
          <select value={unit} onChange={e => { const u = e.target.value as 'minutes' | 'hours'; setUnit(u); setF({ ...f, duration_minutes: u === 'hours' ? Math.max(60, Math.round(f.duration_minutes / 60) * 60) : f.duration_minutes }); }} style={{ maxWidth: 120 }}><option value="minutes">minutes</option><option value="hours">hours</option></select>
        </span>
      </label>
    </div>
    {total > 0 ? (
      <div className="preview-box" style={{ marginTop: 0 }}>
        <strong>Plan:</strong> {total} emails from {inboxes.length || 0} inbox{inboxes.length === 1 ? '' : 'es'}, taking turns (inbox 1, inbox 2 … then back to inbox 1).{'\n'}
        • Each inbox sends about <b>{perInbox}</b>, one every <b>{Math.round(interval)} s</b>{'\n'}
        • An email goes out roughly every <b>{gap < 1 ? gap.toFixed(1) : Math.round(gap)} s</b> overall{'\n'}
        • Done in about <b>{fmtMinutes(Math.max(1, Math.ceil(finish)))}</b>{'\n'}
        • Follow-ups go out on their own day schedule, from the same inbox, as replies in the same thread
        {warnings.length > 0 && <span className="error-note" style={{ display: 'block' }}>{warnings.map(w => `\n⚠ ${w}`).join('')}</span>}
      </div>
    ) : <p className="variable-help">Select a list with contacts to see the sending plan.</p>}
  </>;
}

function AiWriter({ onClose, onDone }: { onClose: () => void; onDone: (steps: { subject: string; body: string; wait_days: number }[]) => void }) {
  const settings = useQuery(settingsOptions()).data?.settings;
  const { run, busy } = useAction();
  const [f, setF] = useState({ offer: settings?.offer ?? '', audience: 'Small Shopify store owners with slow or outdated websites', tone: 'friendly, casual, confident', steps: 3 });
  return (
    <div className="preview-box" style={{ margin: '14px 0', borderLeft: '3px solid var(--primary)' }}>
      <strong><Sparkles size={14} /> Write this sequence with AI</strong>{'\n'}
      <label className="form-field" style={{ marginTop: 10 }}>What do you offer?<textarea rows={3} value={f.offer} onChange={e => setF({ ...f, offer: e.target.value })} placeholder="e.g. I redesign Shopify stores so they load fast and convert better" /></label>
      <label className="form-field">Who are you emailing?<input value={f.audience} onChange={e => setF({ ...f, audience: e.target.value })} /></label>
      <div className="form-grid">
        <label className="form-field">Tone<input value={f.tone} onChange={e => setF({ ...f, tone: e.target.value })} /></label>
        <label className="form-field">Emails (incl. follow-ups)<input type="number" min={1} max={6} value={f.steps} onChange={e => setF({ ...f, steps: Number(e.target.value) })} /></label>
      </div>
      <div className="toolbar" style={{ justifyContent: 'flex-start' }}>
        <button type="button" className="button primary" disabled={busy || f.offer.trim().length < 5} onClick={async () => { const r = await run(() => aiWriteSequence({ data: f }), 'Sequence written — review and edit it'); if (r?.steps.length) onDone(r.steps); }}><Sparkles size={14} />{busy ? 'Writing…' : 'Write sequence'}</button>
        <button type="button" className="button secondary" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

function Insights({ campaign, onClose }: { campaign: Campaign; onClose: () => void }) {
  const q = useQuery({ queryKey: ['workspace', 'insights', campaign.id], queryFn: () => getInsights({ data: { id: campaign.id } }) });
  const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : '—');
  const d = q.data;
  return (
    <Modal title={`Insights · ${campaign.name}`} onClose={onClose} wide>
      {q.isLoading && <p className="variable-help">Loading…</p>}
      {q.error && <p className="error-note">{String((q.error as Error).message)}</p>}
      {d && <>
        <div className="field-heading">Reply rate by email and version</div>
        <div className="table-wrap"><table><thead><tr><th>Email</th><th>Version</th><th>Sent</th><th>Replied</th><th>Reply rate</th></tr></thead>
          <tbody>{d.steps.map(r => <tr key={`${r.step}-${r.variant}`}><td>{r.step === 0 ? 'Email 1' : `Follow-up ${r.step}`}</td><td>{String.fromCharCode(65 + r.variant)}</td><td>{r.sent}</td><td>{r.replied}</td><td><b>{pct(r.replied, r.sent)}</b></td></tr>)}
            {!d.steps.length && <tr><td colSpan={5} className="variable-help">Nothing sent yet.</td></tr>}</tbody></table></div>
        <div className="field-heading">Inbox performance</div>
        <div className="table-wrap"><table><thead><tr><th>Inbox</th><th>Sent</th><th>Replies</th><th>Reply rate</th><th>Bounces</th></tr></thead>
          <tbody>{d.inboxes.map(r => <tr key={r.email}><td>{r.email}</td><td>{r.sent}</td><td>{r.replied}</td><td>{pct(r.replied, r.sent)}</td><td>{r.bounced} ({pct(r.bounced, r.sent)})</td></tr>)}</tbody></table></div>
        <div className="field-heading">What people replied (AI sorted)</div>
        <div className="check-group">{Object.entries(d.categories).map(([k, v]) => <label key={k}>{k.replace('_', ' ')}: <b>{v}</b></label>)}{!Object.keys(d.categories).length && <span className="variable-help">No replies yet.</span>}</div>
        <p className="variable-help">Tip: an inbox with a much lower reply rate or more bounces than the others is probably landing in spam — give it more warm-up.</p>
      </>}
    </Modal>
  );
}
