import { createFileRoute } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Copy, KeyRound, Plug, Unplug } from 'lucide-react';
import { toast } from 'sonner';
import { Shell } from '@/features/outreach/shell';
import { pageHead } from '@/features/outreach/data';
import { Heading, useAction, when } from '@/features/outreach/ui';
import { createAiKey, disconnectAi, getAiConnections } from '@/lib/ai.functions';

export const Route = createFileRoute('/_authenticated/connect-ai')({ head: () => pageHead('Connect AI'), component: Page });

const GUIDES = [
  { name: 'Claude', steps: ['In Claude, open Settings, then Connectors.', 'Add a custom connector and paste the address above.', 'Press Connect, sign in here and choose what it may do.'] },
  { name: 'ChatGPT', steps: ['In ChatGPT, open Settings and find Apps or Connectors. Custom ones may need Developer mode and a paid plan.', 'Create a new one, paste the address above and choose OAuth.', 'Sign in here and choose what it may do.'] },
  { name: 'Another AI', steps: ['Find where it adds an “MCP server” or “custom connector”.', 'Paste the address above. Most will open a sign-in page here.', 'If it asks for a key or bearer token instead, create one below.'] },
];

function Page() {
  const url = `${window.location.origin}/api/mcp`;
  const query = useQueryClient();
  const { run, busy } = useAction();
  const list = useQuery({ queryKey: ['ai-connections'], queryFn: () => getAiConnections() });
  const [name, setName] = useState('');
  const [access, setAccess] = useState<'read' | 'full'>('read');
  const [key, setKey] = useState('');
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast.success('Copied'), () => toast.error('Could not copy. Select the text and copy it yourself.'));
  const refresh = () => query.invalidateQueries({ queryKey: ['ai-connections'] });

  return (
    <Shell title="Connect AI">
      <Heading eyebrow="YOUR OWN AI" title="Connect your AI" text="Let Claude, ChatGPT or another AI work in your workspace. You choose what it may do, and it only ever sees your account." />
      <section className="panel content-panel" style={{ marginBottom: 20 }}>
        <div className="field-heading"><Plug size={15} /> Your connection address</div>
        <div style={{ display: 'flex', gap: 8 }}><label className="form-field" style={{ flex: 1, margin: 0 }}><input readOnly aria-label="Connection address" value={url} onFocus={e => e.target.select()} /></label><button className="button primary" onClick={() => copy(url)}><Copy size={14} />Copy</button></div>
        <div className="record-grid" style={{ marginTop: 18 }}>{GUIDES.map(g => <div key={g.name}><strong>{g.name}</strong><ol style={{ paddingLeft: 18, marginTop: 6, listStyle: 'decimal' }}>{g.steps.map(s => <li key={s} className="variable-help" style={{ marginBottom: 5 }}>{s}</li>)}</ol></div>)}</div>
      </section>
      <section className="panel content-panel" style={{ marginBottom: 20 }}>
        <div className="field-heading"><Plug size={15} /> Connected AIs</div>
        {list.isError ? <p className="error-note">Could not load your connections. <button onClick={() => list.refetch()}>Try again</button></p> : list.isPending ? <p className="variable-help">Loading…</p> : !list.data.length ? <p className="variable-help">Nothing is connected yet.</p>
          : list.data.map(c => <div className="settings-row" key={c.id}><div><strong>{c.name}{c.client_id ? '' : ' (key)'}</strong><p>{c.access === 'full' ? 'Full access' : 'Read only'} · connected {when(c.created_at)} · {c.last_used_at ? `last used ${when(c.last_used_at)}` : 'not used yet'}</p></div>
            <button className="button secondary" disabled={busy} onClick={async () => { await run(() => disconnectAi({ data: { id: c.id } }), 'Disconnected'); await refresh(); }}><Unplug size={14} />Disconnect</button></div>)}
      </section>
      <section className="panel content-panel">
        <div className="field-heading"><KeyRound size={15} /> Personal key</div>
        <p className="variable-help">Only for AI tools that cannot open a sign-in page. Anyone holding the key can use your workspace, so keep it private. It works until you disconnect it.</p>
        {key ? <><p><strong>Copy it now. It will not be shown again.</strong></p><div style={{ display: 'flex', gap: 8 }}><label className="form-field" style={{ flex: 1 }}><input readOnly aria-label="Your new key" value={key} onFocus={e => e.target.select()} /></label><button className="button primary" onClick={() => copy(key)}><Copy size={14} />Copy</button><button className="button secondary" onClick={() => setKey('')}>Done</button></div></>
          : <form onSubmit={async e => { e.preventDefault(); const r = await run(() => createAiKey({ data: { name, access } })); if (r) { setKey(r.key); setName(''); await refresh(); } }}>
            <div className="form-grid"><label className="form-field">Name<input required maxLength={80} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Cursor on my laptop" /></label>
              <label className="form-field">It may<select value={access} onChange={e => setAccess(e.target.value as 'read' | 'full')}><option value="read">Read only</option><option value="full">Read, change and send</option></select></label></div>
            <button className="button secondary" disabled={busy}><KeyRound size={14} />Create key</button></form>}
      </section>
    </Shell>
  );
}
