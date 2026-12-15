import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Flame, Send, Sparkles, Clock, MessageCircleReply, PauseCircle } from 'lucide-react';
import { getFollowups, saveFollowupSettings, sendFollowup, updateLead, scanLeadsNow, type FollowupLead, type FollowupSettings } from '@/lib/followups.functions';
import type { MailThread } from '@/lib/mailbox.functions';
import { useAction, Empty, when } from './ui';

const css = `.fu-section{margin-bottom:22px}.fu-section>h3{font-size:13px;display:flex;align-items:center;gap:8px;margin:0 0 10px}.fu-card{border:1px solid var(--border);border-radius:9px;padding:14px;margin-bottom:10px;background:var(--card)}.fu-top{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:baseline}.fu-top strong{font-size:12px}.fu-top small{font-size:10px;color:var(--muted-foreground)}.fu-card p{font-size:11px;margin-top:5px}.fu-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}.fu-actions .button{min-height:32px;padding:6px 11px}.fu-settings{display:flex;flex-wrap:wrap;gap:12px;align-items:center;padding:14px;border:1px solid var(--border);border-radius:9px;margin-bottom:16px;background:color-mix(in oklch,var(--muted) 45%,var(--card))}.fu-settings label{font-size:11px;display:flex;align-items:center;gap:6px}.fu-settings select,.fu-settings input[type=number]{border:1px solid var(--input);border-radius:6px;padding:5px 7px;font-size:11px;background:var(--card);color:var(--foreground)}.fu-settings input[type=number]{width:56px}`;

const STATUS: Record<string, string> = { interested: '🔥 Interested', question: '❓ Asked a question' };
const toThread = (l: FollowupLead): MailThread => ({ thread_key: l.thread_key, inbox_id: l.inbox_id, subject: l.subject, counterpart: l.counterpart, counterpart_name: l.counterpart_name, snippet: '', last_at: l.last_inbound_at ?? '', messages: 0, unread: 0 });

export function Followups({ onOpen, inboxEmail }: { onOpen: (t: MailThread) => void; inboxEmail: (id: string) => string }) {
  const { run, busy } = useAction();
  const q = useQuery({ queryKey: ['workspace', 'followups'], queryFn: () => getFollowups(), refetchInterval: 60000 });
  if (q.isLoading) return <p className="pagination-note">Loading follow-ups…</p>;
  if (q.error || !q.data) return <p className="error-note">{(q.error as Error | null)?.message ?? 'Could not load follow-ups.'}</p>;
  const { leads, settings, progress } = q.data;
  const active = leads.filter(l => !l.paused);
  const drafts = active.filter(l => l.draft_body);
  const waitingOnYou = active.filter(l => l.last_from === 'them');
  const scheduled = active.filter(l => l.last_from === 'me' && !l.draft_body);
  const stopped = leads.filter(l => l.paused);
  const nextAt = (l: FollowupLead) => l.followups_sent >= settings.followup_max ? null : new Date(new Date(l.last_outbound_at ?? Date.now()).getTime() + settings.followup_wait_days * 86400000).toISOString();

  return (
    <div>
      <style>{css}</style>
      <SettingsBar settings={settings} />
      <p className="variable-help">
        The AI has checked <b>{progress.checked}</b> of <b>{progress.total}</b> conversations with replies from the last {settings.followup_lookback_days} days and found <b>{leads.length}</b> interested buyer{leads.length === 1 ? '' : 's'}.
        {progress.checked < progress.total && ' It keeps checking in the background.'}{' '}
        <button className="text-link" disabled={busy} onClick={() => run(() => scanLeadsNow(), r => r.log.join(' · ') || 'Nothing new to check.')}>{busy ? 'Checking…' : 'Check now'}</button>
      </p>

      {leads.length === 0 ? (
        <Empty icon={<Flame size={24} />} title={progress.checked < progress.total ? 'Looking for interested buyers…' : 'No interested buyers found yet'}
          text="When someone in your inboxes shows interest (asks for a price, demo, sample or call), they appear here, and the app follows up if they go quiet after your reply." />
      ) : <>
        <Section icon={<Sparkles size={15} />} title={`Follow-ups ready to review (${drafts.length})`} hidden={!drafts.length}>
          {drafts.map(l => <DraftCard key={l.inbox_id + l.thread_key} lead={l} onOpen={onOpen} inboxEmail={inboxEmail} />)}
        </Section>
        <Section icon={<MessageCircleReply size={15} />} title={`They replied — waiting on you (${waitingOnYou.length})`} hidden={!waitingOnYou.length}>
          {waitingOnYou.map(l => (
            <LeadCard key={l.inbox_id + l.thread_key} lead={l} inboxEmail={inboxEmail} line={`Their last message: ${when(l.last_inbound_at)}`}>
              <button className="button primary" onClick={() => onOpen(toThread(l))}>Open and reply</button>
              <LeadButton lead={l} action="not_buyer" label="Not a buyer" />
            </LeadCard>
          ))}
        </Section>
        <Section icon={<Clock size={15} />} title={`Following up automatically (${scheduled.length})`} hidden={!scheduled.length}>
          {scheduled.map(l => {
            const next = nextAt(l);
            return (
              <LeadCard key={l.inbox_id + l.thread_key} lead={l} inboxEmail={inboxEmail}
                line={`${l.followups_sent} of ${settings.followup_max} follow-ups sent · ${next ? `next ${settings.followup_mode === 'auto' ? 'sends' : 'draft'} around ${when(next)}` : 'no more follow-ups planned'}${l.error ? ` · ⚠ ${l.error}` : ''}`}>
                <button className="button secondary" onClick={() => onOpen(toThread(l))}>Open</button>
                <LeadButton lead={l} action="stop" label="Stop following up" />
                <LeadButton lead={l} action="not_buyer" label="Not a buyer" />
              </LeadCard>
            );
          })}
        </Section>
        <Section icon={<PauseCircle size={15} />} title={`Stopped (${stopped.length})`} hidden={!stopped.length}>
          {stopped.map(l => (
            <LeadCard key={l.inbox_id + l.thread_key} lead={l} inboxEmail={inboxEmail} line="Follow-ups stopped">
              <button className="button secondary" onClick={() => onOpen(toThread(l))}>Open</button>
              <LeadButton lead={l} action="resume" label="Resume follow-ups" />
            </LeadCard>
          ))}
        </Section>
      </>}
    </div>
  );
}

function Section({ icon, title, hidden, children }: { icon: React.ReactNode; title: string; hidden: boolean; children: React.ReactNode }) {
  if (hidden) return null;
  return <div className="fu-section"><h3>{icon}{title}</h3>{children}</div>;
}

function LeadCard({ lead, line, inboxEmail, children }: { lead: FollowupLead; line: string; inboxEmail: (id: string) => string; children: React.ReactNode }) {
  return (
    <div className="fu-card">
      <div className="fu-top"><strong>{lead.counterpart_name || lead.counterpart} <span className="subtle-chip">{STATUS[lead.ai_status] ?? lead.ai_status}</span></strong><small>{lead.counterpart} · via {inboxEmail(lead.inbox_id)}</small></div>
      <p><b>{lead.subject || '(no subject)'}</b> — {lead.ai_summary}</p>
      <p className="variable-help" style={{ margin: '4px 0 0' }}>{line}</p>
      <div className="fu-actions">{children}</div>
    </div>
  );
}

function LeadButton({ lead, action, label }: { lead: FollowupLead; action: 'stop' | 'resume' | 'discard_draft' | 'not_buyer'; label: string }) {
  const { run, busy } = useAction();
  return <button className="button secondary" disabled={busy} onClick={() => run(() => updateLead({ data: { inbox_id: lead.inbox_id, thread_key: lead.thread_key, action } }), 'Updated')}>{label}</button>;
}

function DraftCard({ lead, onOpen, inboxEmail }: { lead: FollowupLead; onOpen: (t: MailThread) => void; inboxEmail: (id: string) => string }) {
  const { run, busy } = useAction();
  const [body, setBody] = useState(lead.draft_body ?? '');
  return (
    <LeadCard lead={lead} inboxEmail={inboxEmail} line={`Follow-up ${lead.followups_sent + 1} · quiet since ${when(lead.last_outbound_at)}`}>
      <div style={{ width: '100%' }}>
        <textarea className="search-input" rows={5} value={body} onChange={e => setBody(e.target.value)} style={{ width: '100%', minHeight: 110 }} />
        <div className="fu-actions">
          <button className="button primary" disabled={busy || !body.trim()} onClick={() => run(() => sendFollowup({ data: { inbox_id: lead.inbox_id, thread_key: lead.thread_key, body } }), `Follow-up sent to ${lead.counterpart}`)}><Send size={13} />{busy ? 'Sending…' : 'Send'}</button>
          <button className="button secondary" onClick={() => onOpen(toThread(lead))}>Open conversation</button>
          <LeadButton lead={lead} action="discard_draft" label="Skip this time" />
          <LeadButton lead={lead} action="stop" label="Stop following up" />
        </div>
      </div>
    </LeadCard>
  );
}

function SettingsBar({ settings }: { settings: FollowupSettings }) {
  const { run, busy } = useAction();
  const save = (patch: Partial<FollowupSettings>) => run(() => saveFollowupSettings({ data: { ...settings, ...patch } }), 'Follow-up settings saved');
  return (
    <div className="fu-settings">
      <label><input type="checkbox" checked={settings.followup_enabled} disabled={busy} onChange={e => save({ followup_enabled: e.target.checked })} />Follow up with quiet buyers</label>
      <label>Mode
        <select value={settings.followup_mode} disabled={busy} onChange={e => { const m = e.target.value as 'review' | 'auto'; if (m === 'auto' && !confirm('Auto-send: the AI’s follow-ups will be sent without you reviewing them. Turn it on?')) return; save({ followup_mode: m }); }}>
          <option value="review">Review first (I tap Send)</option>
          <option value="auto">Auto-send</option>
        </select>
      </label>
      <label>After<input type="number" min={1} max={30} defaultValue={settings.followup_wait_days} disabled={busy} onBlur={e => { const v = Number(e.target.value); if (v >= 1 && v <= 30 && v !== settings.followup_wait_days) save({ followup_wait_days: v }); }} />days of silence</label>
      <label>Max<input type="number" min={1} max={6} defaultValue={settings.followup_max} disabled={busy} onBlur={e => { const v = Number(e.target.value); if (v >= 1 && v <= 6 && v !== settings.followup_max) save({ followup_max: v }); }} />follow-ups</label>
      <label>Look back
        <select value={settings.followup_lookback_days} disabled={busy} onChange={e => save({ followup_lookback_days: Number(e.target.value) })}>
          {[30, 60, 90, 180, 365].map(d => <option key={d} value={d}>{d} days</option>)}
        </select>
      </label>
    </div>
  );
}
