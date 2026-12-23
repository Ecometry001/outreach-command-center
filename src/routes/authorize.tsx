import { createFileRoute, redirect } from '@tanstack/react-router';
import { useState } from 'react';
import { ShieldCheck, Sparkles } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Brand } from '@/features/outreach/shell';
import { pageHead } from '@/features/outreach/data';
import { approveAi, getAiRequest } from '@/lib/ai.functions';

const FIELDS = ['client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'response_type', 'state'] as const;
type Search = Partial<Record<(typeof FIELDS)[number], string>>;

/** An AI app sends the person here to approve the connection. */
export const Route = createFileRoute('/authorize')({
  ssr: false,
  head: () => pageHead('Connect your AI'),
  validateSearch: (s: Record<string, unknown>): { request?: string } => (typeof s['request'] === 'string' ? { request: s['request'] } : {}),
  beforeLoad: async ({ search }) => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw redirect({ to: '/auth', search: { next: `/authorize?request=${search.request ?? ''}` } });
  },
  loaderDeps: ({ search }) => ({ request: search.request ?? '' }),
  loader: async ({ deps }) => {
    const p = params(deps.request);
    if (p.response_type !== 'code' || p.code_challenge_method !== 'S256' || !p.code_challenge) throw new Error('This connection request is incomplete. Please start again from your AI app.');
    return getAiRequest({ data: { client_id: p.client_id ?? '', redirect_uri: p.redirect_uri ?? '' } });
  },
  errorComponent: ({ error }) => <Card title="Could not connect"><p>{error instanceof Error ? error.message : 'Please start again from your AI app.'}</p><a className="button primary" href="/dashboard">Open my workspace</a></Card>,
  component: Page,
});

/** The AI app's request, packed by /api/oauth/authorize so nothing in it is altered on the way. */
function params(request: string): Search {
  let q = new URLSearchParams();
  try { q = new URLSearchParams(atob(request.replace(/^q_/, '').replace(/-/g, '+').replace(/_/g, '/'))); } catch { /* shown as incomplete */ }
  return Object.fromEntries(FIELDS.filter(k => q.has(k)).map(k => [k, q.get(k)!]));
}
function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="auth-form-wrap" style={{ minHeight: '100vh' }}><div className="auth-form"><Brand /><h1 style={{ marginTop: 24 }}>{title}</h1>{children}</div></div>;
}

function Page() {
  const app = Route.useLoaderData();
  const { request } = Route.useSearch();
  const [p] = useState(() => params(request ?? ''));
  const [access, setAccess] = useState<'read' | 'full'>('read');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const target = new URL(p.redirect_uri!);
  const place = target.protocol === 'https:' ? target.host : target.protocol === 'http:' ? 'an app on this computer' : `an app on this device (${target.protocol.slice(0, -1)})`;
  const leave = (extra: Record<string, string>) => {
    for (const [k, v] of Object.entries({ ...extra, ...(p.state !== undefined ? { state: p.state } : {}) })) target.searchParams.set(k, v);
    window.location.assign(target.href);
  };
  async function allow() {
    setBusy(true); setError('');
    try { leave({ code: (await approveAi({ data: { client_id: p.client_id!, redirect_uri: p.redirect_uri!, code_challenge: p.code_challenge!, access } })).code }); }
    catch (e) { setError(e instanceof Error ? e.message : 'Please try again.'); setBusy(false); }
  }
  return (
    <Card title={`Connect “${app.name}”?`}>
      <p>It will be able to use the workspace of <strong>{app.email}</strong>. You will be sent back to <strong>{place}</strong>. Only continue if you started this yourself.</p>
      <label className="form-field" style={{ display: 'block', cursor: 'pointer' }}><input type="radio" name="access" style={{ width: 'auto', height: 'auto', marginRight: 8 }} checked={access === 'read'} onChange={() => setAccess('read')} /><strong>Read only</strong><br /><small>See your inboxes, contacts, campaigns, replies and emails. It cannot change or send anything.</small></label>
      <label className="form-field" style={{ display: 'block', cursor: 'pointer' }}><input type="radio" name="access" style={{ width: 'auto', height: 'auto', marginRight: 8 }} checked={access === 'full'} onChange={() => setAccess('full')} /><strong>Full access</strong><br /><small>Also add contacts, write campaigns, launch or pause them, and send replies from your inboxes.</small></label>
      {error && <p className="error-note" role="alert">{error}</p>}
      <div style={{ display: 'flex', gap: 10 }}><button className="button secondary" disabled={busy} onClick={() => leave({ error: 'access_denied' })}>Cancel</button><button className="button primary" disabled={busy} onClick={allow}><Sparkles size={15} />{busy ? 'Connecting…' : 'Allow'}</button></div>
      <span className="auth-private"><ShieldCheck size={14} />It never sees your passwords. Disconnect any time from Connect AI.</span>
    </Card>
  );
}
