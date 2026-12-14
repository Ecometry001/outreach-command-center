import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { RefreshCw, LogOut } from 'lucide-react';
import { Shell } from '@/features/outreach/shell';
import { workspaceOptions, pageHead } from '@/features/outreach/data';
import { useWorkspace, useAction, Heading } from '@/features/outreach/ui';
import { runEngineNow } from '@/lib/outreach.functions';
import { supabase } from '@/integrations/supabase/client';

export const Route = createFileRoute('/_authenticated/settings')({
  head: () => pageHead('Settings'),
  loader: ({ context }) => context.queryClient.ensureQueryData(workspaceOptions()),
  component: Page,
});

function Page() {
  const data = useWorkspace();
  const { run, busy } = useAction();
  const query = useQueryClient();
  const navigate = useNavigate();
  return (
    <Shell title="Settings" unread={data.stats['unread'] ?? 0}>
      <Heading eyebrow="WORKSPACE" title="Settings" text="How sending works and a manual control for testing." />
      <section className="panel content-panel">
        <div className="settings-row"><div><strong>Automatic sending and reply checks</strong><p>Every few minutes the app sends due emails (inside each campaign’s window, respecting daily limits and random gaps) and checks every inbox for new replies.</p></div></div>
        <div className="settings-row"><div><strong>Run now</strong><p>Send anything that is due and check all inboxes for replies right away.</p></div>
          <button className="button primary" disabled={busy} onClick={() => run(() => runEngineNow(), r => [...r.sent, ...r.replies].join(' · ') || 'Nothing due right now.')}><RefreshCw size={15} />{busy ? 'Working…' : 'Run now'}</button></div>
        <div className="settings-row"><div><strong>Safe sending tips</strong><p>Keep each Gmail at 30–50 cold emails a day, write plain-text emails, avoid links in the first email, and add more inboxes instead of raising limits.</p></div></div>
        <div className="settings-row"><div><strong>Sign out</strong><p>You are the only owner of this workspace.</p></div>
          <button className="button secondary" onClick={async () => { query.clear(); await supabase.auth.signOut(); await navigate({ to: '/auth', replace: true }); }}><LogOut size={15} />Sign out</button></div>
      </section>
    </Shell>
  );
}
