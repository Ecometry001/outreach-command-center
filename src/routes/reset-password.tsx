import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Brand } from '@/features/outreach/shell';
import { pageHead } from '@/features/outreach/data';
import { authMessage } from '@/lib/ai-auth';

export const Route = createFileRoute('/reset-password')({ ssr: false, head: () => pageHead('Choose a new password'), component: Page });

function Page() {
  const navigate = useNavigate();
  const [ready, setReady] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Opening the emailed link signs the person in; without that there is nothing to reset.
  useEffect(() => { supabase.auth.getSession().then(({ data }) => setReady(!!data.session), () => setReady(false)); }, []);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const password = String(f.get('password') ?? '');
    if (password !== String(f.get('again') ?? '')) { setError('The two passwords do not match.'); return; }
    setBusy(true); setError('');
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      await navigate({ to: '/dashboard', replace: true });
    } catch (err) { setError(authMessage(err).text); } finally { setBusy(false); }
  }
  return (
    <div className="auth-screen">
      <section className="auth-story"><Link to="/"><Brand /></Link><h1>More than emails.<br />Real conversations.</h1></section>
      <section className="auth-form-wrap"><div className="auth-form">
        <div className="eyebrow">YOUR PRIVATE WORKSPACE</div><h1>Choose a new password.</h1>
        {ready === false ? <><p>This reset link has expired or was already used.</p><Link className="button primary" to="/auth">Get a new link</Link></> : <>
          <p>You will be signed in as soon as it is saved.</p>
          {error && <p className="error-note" role="alert">{error}</p>}
          <form onSubmit={submit}>
            <label className="form-field">New password<input type="password" name="password" autoComplete="new-password" minLength={8} required placeholder="At least 8 characters" /></label>
            <label className="form-field">New password again<input type="password" name="again" autoComplete="new-password" minLength={8} required /></label>
            <button className="button primary" disabled={busy || !ready}>{busy ? 'Saving…' : 'Save and open my workspace'}<ArrowRight size={16} /></button>
          </form></>}
      </div></section>
    </div>
  );
}
