import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { ShieldCheck, ArrowRight } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Brand } from '@/features/outreach/shell';
import { pageHead } from '@/features/outreach/data';
import { LookMenu } from '@/features/outreach/look-menu';
import { InstallButton } from '@/features/outreach/install';
import { authMessage, safeNext } from '@/lib/ai-auth';

export const Route = createFileRoute('/auth')({
  head: () => pageHead('Sign in'),
  validateSearch: (s: Record<string, unknown>): { next?: string } => (typeof s['next'] === 'string' ? { next: s['next'] } : {}),
  component: Auth,
});

type Mode = 'signin' | 'signup' | 'forgot';
const COPY = {
  signin: { title: 'Welcome back.', text: 'Sign in to keep your conversations moving.', button: 'Sign in' },
  signup: { title: 'Make it yours.', text: 'Create your free account. You get your own private workspace — your inboxes, lists and campaigns are visible only to you.', button: 'Create free account' },
  forgot: { title: 'Reset your password.', text: 'Enter your email and we will send you a link to choose a new password.', button: 'Send reset link' },
} as const;

function Auth() {
  const next = safeNext(Route.useSearch().next);
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>('signin');
  const [signupOpen, setSignupOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const [email, setEmail] = useState('');
  const [error, setError] = useState<ReturnType<typeof authMessage> | null>(null);
  const [notice, setNotice] = useState('');
  const form = useRef<HTMLFormElement>(null);

  // Only used to hide "Create a free account" when sign-ups are paused. It never blocks signing in.
  useEffect(() => { supabase.rpc('signup_available').then(({ data }) => { if (data === false) setSignupOpen(false); }, () => {}); }, []);

  // Already signed in? Go straight to the workspace.
  useEffect(() => { supabase.auth.getSession().then(({ data }) => { if (data.session) void navigate({ href: next, replace: true }); }, () => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (m: Mode) => { setMode(m); setError(null); setNotice(''); };
  const back = () => window.location.origin + (next === '/dashboard' ? '' : `/auth?next=${encodeURIComponent(next)}`);

  async function attempt(fn: () => Promise<void>) {
    setBusy(true); setError(null); setNotice('');
    try { await fn(); } catch (e) { setError(authMessage(e)); } finally { setBusy(false); }
  }
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // Read the boxes themselves, so details filled in by a password manager always count.
    const data = new FormData(e.currentTarget);
    const address = String(data.get('email') ?? '').trim().toLowerCase(), password = String(data.get('password') ?? '');
    setEmail(address);
    return attempt(async () => {
      if (mode === 'forgot') {
        const { error } = await supabase.auth.resetPasswordForEmail(address, { redirectTo: `${window.location.origin}/reset-password` });
        if (error) throw error;
        setNotice('If that email has an account, a reset link is on its way. Check your spam folder too.');
        return;
      }
      if (mode === 'signup') {
        const { data: made, error } = await supabase.auth.signUp({ email: address, password, options: { emailRedirectTo: back() } });
        if (error) throw error;
        if (!made.session) { setMode('signin'); setNotice('Check your email to confirm your account, then sign in here.'); return; }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: address, password });
        if (error) throw error;
      }
      await navigate({ href: next, replace: true });
    });
  };
  const resend = () => attempt(async () => {
    const { error } = await supabase.auth.resend({ type: 'signup', email, options: { emailRedirectTo: back() } });
    if (error) throw error;
    setNotice(`A new confirmation link was sent to ${email}. Check your spam folder too.`);
  });

  const copy = COPY[mode];
  return (
    <div className="auth-screen"><div className="auth-look"><LookMenu /></div>
      <section className="auth-story"><Link to="/"><Brand /></Link><h1>More than emails.<br />Real conversations.</h1><p>A calmer, more personal way to reach the right people. Your inboxes, contacts, and campaigns. All in one private workspace.</p><small>No tracking pixels. No noise. Just thoughtful outreach.</small></section>
      <section className="auth-form-wrap"><div className="auth-form">
        <div className="eyebrow">YOUR PRIVATE WORKSPACE</div><h1>{copy.title}</h1><p>{copy.text}</p>
        {next.startsWith('/authorize') && !notice && !error && <div className="notice">Sign in to connect your AI to your workspace.</div>}
        {notice && <div className="notice" role="status">{notice}</div>}
        {error && <p className="error-note" role="alert">{error.text}</p>}
        {error?.kind === 'unconfirmed' && <div className="auth-switch"><button type="button" disabled={busy} onClick={resend}>Send a new confirmation link</button></div>}
        <form ref={form} onSubmit={submit}>
          <label className="form-field">Email address<input type="email" name="email" autoComplete="email" required placeholder="you@gmail.com" defaultValue={email} /></label>
          {mode !== 'forgot' && <label className="form-field">Password<input type={show ? 'text' : 'password'} name="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} minLength={mode === 'signup' ? 8 : undefined} required placeholder={mode === 'signup' ? 'At least 8 characters' : 'Your password'} /></label>}
          {mode !== 'forgot' && <div className="auth-switch" style={{ display: 'flex', justifyContent: 'space-between', margin: '0 0 14px' }}><button type="button" onClick={() => setShow(!show)}>{show ? 'Hide password' : 'Show password'}</button>{mode === 'signin' && <button type="button" onClick={() => go('forgot')}>Forgot password?</button>}</div>}
          <button className="button primary" disabled={busy}>{busy ? 'Please wait…' : copy.button}<ArrowRight size={16} /></button>
        </form>
        {mode === 'forgot' ? <div className="auth-switch"><button type="button" onClick={() => go('signin')}>Back to sign in</button></div>
          : signupOpen ? <div className="auth-switch">{mode === 'signup' ? 'Already have an account?' : 'New here?'}<button type="button" onClick={() => go(mode === 'signup' ? 'signin' : 'signup')}>{mode === 'signup' ? 'Sign in' : 'Create a free account'}</button></div>
          : <p className="auth-private">Sign-ups are paused right now.</p>}
        <span className="auth-private"><ShieldCheck size={14} />Every account has its own private workspace</span><InstallButton />
      </div></section>
    </div>
  );
}
