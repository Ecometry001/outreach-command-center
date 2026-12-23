// Server-only: lets a person's own AI (Claude, ChatGPT, Cursor…) sign in to their workspace with OAuth 2.1 + PKCE.
// Codes and tokens are random and only their SHA-256 is stored, so the database never holds a usable key.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '@/integrations/supabase/client.server';
import { redirectAllowed, safeRedirect } from './ai-auth';

const db = supabaseAdmin as unknown as SupabaseClient;
const ACCESS_SECONDS = 3600;
const REFRESH_DAYS = 90;
export type Access = 'read' | 'full';
export const hash = (v: string) => createHash('sha256').update(v).digest('hex');
const secret = (prefix: string) => prefix + randomBytes(32).toString('base64url');
const later = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();

export const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'authorization, content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id', 'access-control-expose-headers': 'www-authenticate, mcp-session-id' };
export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers: { ...CORS, 'cache-control': 'no-store', ...headers } });
export const preflight = () => new Response(null, { status: 204, headers: CORS });
const oauthError = (error: string, error_description: string, status = 400) => json({ error, error_description }, status);

export function siteOrigin(request: Request) {
  const u = new URL(request.url);
  return ['localhost', '127.0.0.1'].includes(u.hostname) ? u.origin : `https://${u.host}`;
}
export const resourceMetadata = (request: Request) => {
  const origin = siteOrigin(request);
  return json({ resource: `${origin}/api/mcp`, authorization_servers: [origin], scopes_supported: ['workspace'], bearer_methods_supported: ['header'], resource_name: 'Ecomertry Outreacher Pro' });
};
export const serverMetadata = (request: Request) => {
  const origin = siteOrigin(request);
  return json({
    issuer: origin, authorization_endpoint: `${origin}/api/oauth/authorize`, token_endpoint: `${origin}/api/oauth/token`, registration_endpoint: `${origin}/api/oauth/register`,
    response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'], scopes_supported: ['workspace'],
  });
};

/** Sends the person to the approval page, carrying the AI app's request exactly as it was written. */
export function startAuthorize(request: Request) {
  const query = new URLSearchParams(new URL(request.url).search).toString(); // always plain ASCII
  if (query.length > 6000) return oauthError('invalid_request', 'Request too large.');
  return new Response(null, { status: 302, headers: { location: `/authorize?request=q_${Buffer.from(query).toString('base64url')}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
}

export async function registerClient(request: Request) {
  const text = await request.text();
  if (text.length > 20000) return oauthError('invalid_client_metadata', 'Request too large.', 413);
  let b: { redirect_uris?: unknown; client_name?: unknown };
  try { b = JSON.parse(text) ?? {}; } catch { return oauthError('invalid_client_metadata', 'Send JSON.'); }
  const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris : [];
  if (!uris.length || uris.length > 10 || !uris.every(u => typeof u === 'string' && u.length <= 500 && safeRedirect(u))) return oauthError('invalid_redirect_uri', 'Provide 1 to 10 https, localhost or app redirect addresses.');
  const name = (typeof b.client_name === 'string' ? b.client_name : '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, '').trim().slice(0, 80) || 'AI assistant';
  const client_id = secret('aic_');
  const { error } = await db.from('ai_clients').insert({ client_id, name, redirect_uris: uris });
  if (error) { console.error('[ai] register', error.message); return oauthError('server_error', 'Could not register right now.', 500); }
  return json({ client_id, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: name, redirect_uris: uris, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }, 201);
}

export async function findClient(clientId: string, redirectUri: string) {
  const { data } = await db.from('ai_clients').select('client_id,name,redirect_uris').eq('client_id', clientId).maybeSingle();
  const client = data as { client_id: string; name: string; redirect_uris: string[] } | null;
  if (!client || !redirectAllowed(redirectUri, client.redirect_uris)) throw new Error('This connection request is not valid. Please start again from your AI app.');
  return client;
}

/** The signed-in person pressed Allow: hand the AI a one-time code that works for 5 minutes. */
export async function createGrant(userId: string, p: { client_id: string; redirect_uri: string; code_challenge: string; access: Access }) {
  const client = await findClient(p.client_id, p.redirect_uri);
  const code = secret('aicode_');
  const { error } = await db.from('ai_connections').insert({ user_id: userId, client_id: client.client_id, name: client.name, access: p.access, code_hash: hash(code), code_challenge: p.code_challenge, redirect_uri: p.redirect_uri, code_expires_at: later(300) });
  if (error) throw new Error('Could not save the connection. Please try again.');
  return code;
}

const newTokens = () => {
  const access = secret('ait_'), refresh = secret('air_');
  return {
    row: { access_hash: hash(access), access_expires_at: later(ACCESS_SECONDS), refresh_hash: hash(refresh), refreshed_at: new Date().toISOString() },
    body: { access_token: access, token_type: 'Bearer', expires_in: ACCESS_SECONDS, refresh_token: refresh, scope: 'workspace' },
  };
};

export async function exchangeToken(request: Request) {
  const text = await request.text();
  if (text.length > 20000) return oauthError('invalid_request', 'Request too large.', 413);
  const f = new URLSearchParams(text);
  const get = (k: string) => f.get(k) ?? '';
  const clientId = get('client_id');
  if (!clientId) return oauthError('invalid_request', 'client_id is required.');
  const tokens = newTokens();

  if (get('grant_type') === 'authorization_code') {
    // The code is used up in the same step that reads it, so it can never be redeemed twice.
    const { data } = await db.from('ai_connections').update({ code_hash: null }).eq('code_hash', hash(get('code'))).eq('client_id', clientId).gt('code_expires_at', new Date().toISOString()).select('id,code_challenge,redirect_uri');
    const grant = (data as { id: string; code_challenge: string; redirect_uri: string }[] | null)?.[0];
    if (!grant) return oauthError('invalid_grant', 'This code is not valid or has expired.');
    const got = Buffer.from(createHash('sha256').update(get('code_verifier')).digest('base64url'));
    const want = Buffer.from(grant.code_challenge);
    if (got.length !== want.length || !timingSafeEqual(got, want) || get('redirect_uri') !== grant.redirect_uri) {
      await db.from('ai_connections').delete().eq('id', grant.id);
      return oauthError('invalid_grant', 'The sign-in check did not match.');
    }
    const { error } = await db.from('ai_connections').update({ ...tokens.row, code_challenge: null, code_expires_at: null }).eq('id', grant.id);
    return error ? oauthError('server_error', 'Could not finish connecting.', 500) : json(tokens.body);
  }

  if (get('grant_type') === 'refresh_token') {
    const h = hash(get('refresh_token'));
    const fresh = new Date(Date.now() - REFRESH_DAYS * 86400_000).toISOString();
    let { data } = await db.from('ai_connections').update({ ...tokens.row, prev_refresh_hash: h }).eq('refresh_hash', h).eq('client_id', clientId).gt('refreshed_at', fresh).select('id');
    // Some apps refresh twice at the same moment, or lose the answer: the previous token still works for one minute.
    if (!data?.length) ({ data } = await db.from('ai_connections').update(tokens.row).eq('prev_refresh_hash', h).eq('client_id', clientId).gt('refreshed_at', new Date(Date.now() - 60_000).toISOString()).select('id'));
    return data?.length ? json(tokens.body) : oauthError('invalid_grant', 'Please connect again.');
  }
  return oauthError('unsupported_grant_type', 'Use authorization_code or refresh_token.');
}

export type Connection = { id: string; user_id: string; access: Access; name: string };
export async function authenticate(request: Request): Promise<Connection | null> {
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!token) return null;
  const { data } = await db.from('ai_connections').select('id,user_id,access,name,access_expires_at,last_used_at').eq('access_hash', hash(token)).maybeSingle();
  const c = data as (Connection & { access_expires_at: string | null; last_used_at: string | null }) | null;
  if (!c || (c.access_expires_at && new Date(c.access_expires_at).getTime() < Date.now())) return null;
  if (!c.last_used_at || Date.now() - new Date(c.last_used_at).getTime() > 60_000) await db.from('ai_connections').update({ last_used_at: new Date().toISOString() }).eq('id', c.id);
  return { id: c.id, user_id: c.user_id, access: c.access, name: c.name };
}

export async function listConnections(userId: string) {
  const { data, error } = await db.from('ai_connections').select('id,name,access,created_at,last_used_at,client_id').eq('user_id', userId).not('access_hash', 'is', null).order('created_at', { ascending: false }).limit(100);
  if (error) throw new Error('Could not load your connected AIs.');
  return (data ?? []) as { id: string; name: string; access: Access; created_at: string; last_used_at: string | null; client_id: string | null }[];
}
export async function removeConnection(userId: string, id: string) {
  const { error } = await db.from('ai_connections').delete().eq('id', id).eq('user_id', userId);
  if (error) throw new Error('Could not disconnect. Please try again.');
}
/** A personal key, for AI tools that cannot open a sign-in page. Shown once. */
export async function createKey(userId: string, name: string, access: Access) {
  const key = secret('aik_');
  const { error } = await db.from('ai_connections').insert({ user_id: userId, name, access, access_hash: hash(key) });
  if (error) throw new Error('Could not create the key. Please try again.');
  return key;
}
