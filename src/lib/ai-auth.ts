// Pure rules for the "Connect your AI" sign-in flow (kept free of server imports so they can be tested).

/** Where an AI app may send the person back to: https, this computer, or an app's own link type (cursor://, vscode://). */
export function safeRedirect(uri: string): boolean {
  let u: URL;
  try { u = new URL(uri); } catch { return false; }
  if (u.hash || u.username || u.password) return false;
  if (u.protocol === 'https:') return true;
  if (u.protocol === 'http:') return ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  return /^[a-z][a-z0-9+.-]*:$/.test(u.protocol) && !['javascript:', 'data:', 'vbscript:', 'file:', 'blob:', 'about:', 'ftp:', 'ws:', 'wss:', 'mailto:', 'tel:', 'sms:', 'view-source:', 'filesystem:'].includes(u.protocol);
}

/** Desktop apps pick a new port on each run, so the port is ignored for addresses on this computer only. */
export function redirectAllowed(uri: string, registered: string[]): boolean {
  if (!safeRedirect(uri)) return false;
  if (registered.includes(uri)) return true;
  const local = (v: string) => { try { const u = new URL(v); if (u.protocol !== 'http:' || !safeRedirect(v)) return null; u.port = ''; return u.href; } catch { return null; } };
  const wanted = local(uri);
  return wanted !== null && registered.some(r => local(r) === wanted);
}

/** After signing in, only ever go to a page inside this site. */
export function safeNext(next: unknown): string {
  if (typeof next !== 'string' || !next.startsWith('/') || /[\\\u0000-\u001f]/.test(next)) return '/dashboard';
  try {
    const u = new URL(next, 'https://app.invalid');
    if (u.origin !== 'https://app.invalid' || u.pathname.startsWith('//')) return '/dashboard';
    return u.pathname + u.search;
  } catch { return '/dashboard'; }
}

/** Turns sign-in errors into something the person can act on. */
export function authMessage(error: unknown): { text: string; kind: 'unconfirmed' | 'password' | 'other' } {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (/not confirmed/i.test(raw)) return { kind: 'unconfirmed', text: 'This email has not been confirmed yet. Open the confirmation link we emailed you, or send a new one below.' };
  if (/invalid login credentials|invalid_credentials/i.test(raw)) return { kind: 'password', text: 'That email and password do not match. Check them, or reset your password below.' };
  if (/rate limit|too many|security purposes/i.test(raw)) return { kind: 'other', text: 'Too many tries. Please wait a minute, then try again.' };
  if (/fetch|network|timeout|timed out/i.test(raw)) return { kind: 'other', text: 'We could not reach the server. Check your internet connection and try again.' };
  return { kind: 'other', text: raw && raw !== '{}' ? raw : 'Something went wrong. Please try again.' };
}
