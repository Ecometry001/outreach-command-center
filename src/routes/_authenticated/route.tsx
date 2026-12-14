import { createFileRoute, Outlet, redirect } from '@tanstack/react-router';
import { supabase } from '@/integrations/supabase/client';

// Every page inside the workspace needs a signed-in owner. Runs in the browser only,
// because the login session lives in browser storage.
export const Route = createFileRoute('/_authenticated')({
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw redirect({ to: '/auth' });
  },
  pendingComponent: () => <div className="empty-state"><p>Loading your workspace…</p></div>,
  component: () => <Outlet />,
});
