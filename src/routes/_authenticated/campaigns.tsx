import { createFileRoute, Link } from '@tanstack/react-router';
import { useState } from 'react';
import { Send, Plus, Pencil, Trash2, Play, Pause, Eye } from 'lucide-react';
import { Shell } from '@/features/outreach/shell';
import { workspaceOptions, pageHead } from '@/features/outreach/data';
import { useWorkspace, useAction, Modal, Heading, Empty } from '@/features/outreach/ui';
import { saveCampaign, campaignState, deleteRecord, type Workspace } from '@/lib/outreach.functions';
import { personalize } from '@/lib/outreach-rules';

export const Route = createFileRoute('/_authenticated/campaigns')({
  head: () => pageHead('Campaigns'),
  loader: ({ context }) => context.queryClient.ensureQueryData(workspaceOptions()),
  component: Page,
});

type Campaign = Workspace['campaigns'][number] & { campaign_steps: { position: number; wait_days: number; subject: string; body: string }[]; campaign_lists: { list_id: string }[]; campaign_inboxes: { inbox_id: string }[]; sent_emails: { count: number }[]; replies: { count: number }[] };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function Page() {
  const data = useWorkspace();
  const { run, busy } = useAction();
  const [editing, setEditing] = useState<Campaign | 'new' | null>(null);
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
                <div className="record-card-header"><span className="stat-icon violet"><Send size={17} /></span><div><h3>{c.name}</h3><p>{c.campaign_steps.length} steps · {c.campaign_inboxes.length} inboxes · {c.campaign_lists.length} lists</p></div><span className={`status ${c.state === 'active' ? 'active' : ''}`}>{c.state}</span></div>
                <div className="record-card-body"><span>Sent <strong>{sent}</strong></span><span>Replies <strong>{replies}</strong></span><span>Reply rate <strong>{sent ? ((replies / sent) * 100).toFixed(1) : '0'}%</strong></span></div>
                <div className="record-actions">
                  {c.state === 'active' ? <button className="button secondary" disabled={busy} onClick={() => run(() => campaignState({ data: { id: c.id, state: 'paused' } }), 'Campaign paused')}><Pause size={14} />Pause</button>
                    : c.state !== 'completed' && <button className="button primary" disabled={busy} onClick={() => run(() => campaignState({ data: { id: c.id, state: 'active' } }), 'Campaign launched — emails go out during your sending window')}><Play size={14} />{c.state === 'paused' ? 'Resume' : 'Launch'}</button>}
                  <button className="icon-button" aria-label={c.state === 'draft' ? 'Edit' : 'View'} onClick={() => setEditing(c)}>{c.state === 'draft' ? <Pencil size={15} /> : <Eye size={15} />}</button>
                  <button className="icon-button" aria-label="Delete" disabled={busy} onClick={() => { if (confirm(`Delete “${c.name}”? Sent history stays.`)) run(() => deleteRecord({ data: { table: 'campaigns', id: c.id } }), 'Campaign deleted'); }}><Trash2 size={15} /></button>
                </div>
              </section>
            );
          })}
        </div>
      )}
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
    days: campaign?.days ?? [1, 2, 3, 4, 5],
    start_hour: campaign?.start_hour ?? 9,
    end_hour: campaign?.end_hour ?? 17,
    min_gap: campaign?.min_gap ?? 3,
    max_gap: campaign?.max_gap ?? 8,
    steps: campaign?.campaign_steps.length ? [...campaign.campaign_steps].sort((a, b) => a.position - b.position).map(s => ({ wait_days: s.wait_days, subject: s.subject, body: s.body }))
      : [{ wait_days: 0, subject: 'Quick question about {{company|your store}}', body: '{Hi|Hey} {{first_name|there}},\n\n' }, { wait_days: 3, subject: 'follow-up', body: 'Hi {{first_name|there}}, just bumping this up in case it got buried.\n' }],
  });
  const toggle = <K extends 'list_ids' | 'inbox_ids' | 'days'>(key: K, value: (typeof f)[K][number]) => setF({ ...f, [key]: (f[key] as unknown[]).includes(value) ? (f[key] as unknown[]).filter(v => v !== value) : [...(f[key] as unknown[]), value] });
  const setStep = (i: number, patch: Partial<(typeof f.steps)[number]>) => setF({ ...f, steps: f.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const sample = data.contacts.find(c => f.list_ids.includes(c.list_id)) ?? data.contacts[0];
  const fields = sample ? { ...(sample.custom_fields as Record<string, unknown>), email: sample.email, first_name: sample.first_name, last_name: sample.last_name, company: sample.company, website: sample.website } : {};
  const [preview, setPreview] = useState<number | null>(null);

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

        <div className="field-heading">Sending window</div>
        <div className="check-group">{DAYS.map((d, i) => <label key={d}><input type="checkbox" checked={f.days.includes(i)} onChange={() => toggle('days', i)} />{d}</label>)}</div>
        <div className="form-grid">
          <label className="form-field">Start hour<input type="number" min={0} max={23} value={f.start_hour} onChange={e => setF({ ...f, start_hour: Number(e.target.value) })} /></label>
          <label className="form-field">End hour<input type="number" min={1} max={24} value={f.end_hour} onChange={e => setF({ ...f, end_hour: Number(e.target.value) })} /></label>
          <label className="form-field">Min minutes between sends<input type="number" min={1} max={120} value={f.min_gap} onChange={e => setF({ ...f, min_gap: Number(e.target.value) })} /></label>
          <label className="form-field">Max minutes between sends<input type="number" min={1} max={120} value={f.max_gap} onChange={e => setF({ ...f, max_gap: Number(e.target.value) })} /></label>
        </div>
        <label className="form-field">Timezone<input value={f.timezone} onChange={e => setF({ ...f, timezone: e.target.value })} /><small>For example Africa/Lagos, America/New_York, Europe/London.</small></label>

        <div className="field-heading">Sequence</div>
        <p className="variable-help">Variables: {'{{first_name}}'}, {'{{last_name}}'}, {'{{company}}'}, {'{{website}}'}, any CSV column, with a fallback like {'{{first_name|there}}'}. Spin text with {'{Hi|Hello|Hey}'}. Follow-ups are sent as replies in the same thread.</p>
        {f.steps.map((s, i) => (
          <div className="sequence-step" key={i}>
            <div className="step-heading"><strong>{i === 0 ? 'Email 1' : `Follow-up ${i}`}</strong>
              <span style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="icon-button" onClick={() => setPreview(preview === i ? null : i)} aria-label="Preview"><Eye size={14} /></button>
                {i > 0 && <button type="button" className="icon-button" aria-label="Remove step" onClick={() => setF({ ...f, steps: f.steps.filter((_, j) => j !== i) })}><Trash2 size={14} /></button>}
              </span>
            </div>
            {i > 0 && <label className="form-field">Wait (days after previous email)<input type="number" min={0} max={365} value={s.wait_days} onChange={e => setStep(i, { wait_days: Number(e.target.value) })} /></label>}
            {i === 0 ? <label className="form-field">Subject<input required value={s.subject} onChange={e => setStep(i, { subject: e.target.value })} /></label>
              : <input type="hidden" value={s.subject} />}
            <label className="form-field">Message<textarea required rows={7} value={s.body} onChange={e => setStep(i, { body: e.target.value })} /></label>
            {preview === i && <div className="preview-box"><strong>{i === 0 ? personalize(s.subject, fields) : `Re: ${personalize(f.steps[0]?.subject ?? '', fields)}`}</strong>{'\n\n'}{personalize(s.body, fields)}{!sample && '\n\n(Add contacts to preview with real data.)'}</div>}
          </div>
        ))}
        <button type="button" className="button secondary" onClick={() => setF({ ...f, steps: [...f.steps, { wait_days: 3, subject: 'follow-up', body: '' }] })}><Plus size={14} />Add follow-up</button>
      </fieldset>
        <div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>{readOnly ? 'Close' : 'Cancel'}</button>{!readOnly && <button className="button primary" disabled={busy || !f.list_ids.length || !f.inbox_ids.length || !f.days.length}>{busy ? 'Saving…' : 'Save campaign'}</button>}</div>
      </form>
    </Modal>
  );
}
