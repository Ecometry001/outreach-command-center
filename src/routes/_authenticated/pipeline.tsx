import { createFileRoute } from '@tanstack/react-router';
import { queryOptions, useSuspenseQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { KanbanSquare, X } from 'lucide-react';
import { Shell } from '@/features/outreach/shell';
import { workspaceOptions, pageHead } from '@/features/outreach/data';
import { useWorkspace, useAction, Heading, Empty, Modal } from '@/features/outreach/ui';
import { getPipeline, updateLead, STAGES } from '@/lib/growth.functions';

const pipelineOptions = () => queryOptions({ queryKey: ['workspace', 'pipeline'], queryFn: () => getPipeline(), staleTime: 15000 });

export const Route = createFileRoute('/_authenticated/pipeline')({
  head: () => pageHead('Pipeline'),
  loader: ({ context }) => Promise.all([context.queryClient.ensureQueryData(workspaceOptions()), context.queryClient.ensureQueryData(pipelineOptions())]),
  component: Page,
});

type Lead = Awaited<ReturnType<typeof getPipeline>>[number];
const COLORS: Record<string, string> = { replied: 'blue', interested: 'violet', 'call booked': 'orange', 'proposal sent': 'orange', won: 'green', lost: '' };
const money = (n: number) => `$${Math.round(n).toLocaleString()}`;

function Page() {
  const data = useWorkspace();
  const leads = useSuspenseQuery(pipelineOptions()).data;
  const [open, setOpen] = useState<Lead | null>(null);
  const columns = STAGES.filter(s => s !== 'new');
  const won = leads.filter(l => l.stage === 'won').reduce((n, l) => n + Number(l.deal_value || 0), 0);
  const open$ = leads.filter(l => !['won', 'lost'].includes(l.stage)).reduce((n, l) => n + Number(l.deal_value || 0), 0);

  return (
    <Shell title="Pipeline" unread={data.stats['unread'] ?? 0}>
      <Heading eyebrow="DEALS" title="Your lead pipeline" text="Everyone who replied, sorted by how close they are to a deal. Replies move leads here automatically; you move them forward." />
      <div className="stats-grid">
        {[{ label: 'Leads in pipeline', value: leads.filter(l => l.stage !== 'lost').length }, { label: 'Interested', value: leads.filter(l => l.stage === 'interested').length }, { label: 'Open deal value', value: money(open$) }, { label: 'Won', value: money(won) }].map(s => (
          <section className="stat-card" key={s.label}><div><span>{s.label}</span></div><strong>{s.value}</strong></section>
        ))}
      </div>
      {leads.length === 0 ? <section className="panel"><Empty icon={<KanbanSquare size={24} />} title="No leads yet" text="When prospects reply, they appear here so you can track them to a closed deal." /></section> : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 14 }}>
          {columns.map(stage => {
            const items = leads.filter(l => l.stage === stage);
            return (
              <section className="panel" key={stage} style={{ padding: 12 }}>
                <div className="step-heading" style={{ marginBottom: 10 }}><strong style={{ textTransform: 'capitalize' }}>{stage}</strong><span className={`status ${COLORS[stage] === 'green' ? 'connected' : ''}`}>{items.length}</span></div>
                {items.map(l => (
                  <button key={l.id} className="thread-message" style={{ width: '100%', textAlign: 'left', marginBottom: 8, cursor: 'pointer', padding: 12 }} onClick={() => setOpen(l)}>
                    <strong style={{ color: 'var(--foreground)', fontSize: 12, marginBottom: 4 }}>{l.company || l.first_name || l.email}</strong>
                    <span className="variable-help">{l.email}{Number(l.deal_value) ? ` · ${money(Number(l.deal_value))}` : ''}</span>
                  </button>
                ))}
                {!items.length && <p className="variable-help">Nothing here yet.</p>}
              </section>
            );
          })}
        </div>
      )}
      {open && <LeadModal lead={open} onClose={() => setOpen(null)} />}
    </Shell>
  );
}

function LeadModal({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const { run, busy } = useAction();
  const [f, setF] = useState({ stage: lead.stage, deal_value: Number(lead.deal_value || 0), notes: lead.notes || '' });
  return (
    <Modal title={lead.company || lead.email} onClose={onClose}>
      <p className="variable-help">{[lead.first_name, lead.last_name].filter(Boolean).join(' ')} · {lead.email}{lead.website ? ` · ${lead.website}` : ''}</p>
      <form onSubmit={async e => { e.preventDefault(); const r = await run(() => updateLead({ data: { id: lead.id, stage: f.stage as (typeof STAGES)[number], deal_value: f.deal_value, notes: f.notes } }), 'Lead updated'); if (r) onClose(); }}>
        <label className="form-field">Stage<select value={f.stage} onChange={e => setF({ ...f, stage: e.target.value })}>{STAGES.map(s => <option key={s} value={s}>{s}</option>)}</select></label>
        <label className="form-field">Deal value (USD)<input type="number" min={0} value={f.deal_value} onChange={e => setF({ ...f, deal_value: Number(e.target.value) })} /></label>
        <label className="form-field">Notes<textarea rows={5} value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} placeholder="Call notes, budget, next step…" /></label>
        <div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}><X size={14} />Close</button><button className="button primary" disabled={busy}>Save</button></div>
      </form>
    </Modal>
  );
}
