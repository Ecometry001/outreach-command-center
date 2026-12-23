import { describe, expect, it } from 'vitest';
import { authMessage, redirectAllowed, safeNext, safeRedirect } from './ai-auth';

describe('AI connection rules', () => {
  it('accepts real AI apps and refuses dangerous return addresses', () => {
    for (const ok of ['https://claude.ai/api/mcp/auth_callback', 'https://chatgpt.com/connector_platform_oauth_redirect', 'http://localhost:3334/callback', 'cursor://anysphere.cursor-mcp/callback']) expect(safeRedirect(ok)).toBe(true);
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'http://evil.com/cb', 'https://a@evil.com/', 'https://x.com/#a', 'nope']) expect(safeRedirect(bad)).toBe(false);
  });
  it('only returns to addresses the app registered', () => {
    expect(redirectAllowed('https://claude.ai/cb', ['https://claude.ai/cb'])).toBe(true);
    expect(redirectAllowed('https://claude.ai/other', ['https://claude.ai/cb'])).toBe(false);
    expect(redirectAllowed('https://claude.ai:444/cb', ['https://claude.ai/cb'])).toBe(false);
    expect(redirectAllowed('http://127.0.0.1:9999/cb', ['http://127.0.0.1:1/cb'])).toBe(true);
    expect(redirectAllowed('http://127.0.0.1:9999/x', ['http://127.0.0.1:1/cb'])).toBe(false);
  });
  it('never leaves the site after sign-in', () => {
    expect(safeNext('/authorize?client_id=a&state=b')).toBe('/authorize?client_id=a&state=b');
    for (const bad of ['//evil.com', '/\\evil.com', 'https://evil.com', '/.//evil.com', '/\t/evil.com', undefined]) expect(safeNext(bad)).toBe('/dashboard');
  });
  it('explains sign-in failures', () => {
    expect(authMessage(new Error('Email not confirmed')).kind).toBe('unconfirmed');
    expect(authMessage(new Error('Invalid login credentials')).kind).toBe('password');
  });
});
