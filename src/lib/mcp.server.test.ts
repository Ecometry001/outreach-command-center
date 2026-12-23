import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// A tiny stand-in for the database: enough of the query builder for the connection flow, and it records every filter used.
type Row = Record<string, unknown>;
const store = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, log: [] as { table: string; op: string; filters: [string, unknown][] }[] }));
vi.mock('@/integrations/supabase/client.server', () => {
  const from = (table: string) => {
    const tests: ((r: Row) => boolean)[] = [], filters: [string, unknown][] = [];
    let op = 'select', payload: Row | Row[] = {}, single = false;
    const q: Record<string, unknown> = {};
    const chain = (fn?: (...a: never[]) => void) => (...a: unknown[]) => { fn?.(...(a as never[])); return q; };
    for (const m of ['select', 'or', 'order', 'limit', 'range', 'ilike', 'not', 'gte', 'in']) q[m] = chain();
    q['eq'] = chain((c: string, v: unknown) => { filters.push([c, v]); tests.push(r => r[c] === v); });
    q['gt'] = chain((c: string, v: string) => { tests.push(r => String(r[c] ?? '') > v); });
    q['insert'] = chain((v: Row) => { op = 'insert'; payload = v; });
    q['update'] = chain((v: Row) => { op = 'update'; payload = v; });
    q['delete'] = chain(() => { op = 'delete'; });
    q['maybeSingle'] = chain(() => { single = true; }); q['single'] = q['maybeSingle'];
    q['then'] = (done: (r: unknown) => unknown) => {
      store.log.push({ table, op, filters });
      const all = (store.tables[table] ??= []);
      let hit = all.filter(r => tests.every(t => t(r)));
      if (op === 'insert') { hit = [payload].flat().map(r => ({ id: `${table}-${all.length}`, ...r })); all.push(...hit); }
      if (op === 'update') hit.forEach(r => Object.assign(r, payload));
      if (op === 'delete') store.tables[table] = all.filter(r => !hit.includes(r));
      return Promise.resolve({ data: single ? hit[0] ?? null : hit, error: null, count: hit.length }).then(done);
    };
    return q;
  };
  return { supabaseAdmin: { from, rpc: async () => ({ data: {}, error: null }) } };
});

const auth = await import('./ai-auth.server');
const { handleMcp, tools } = await import('./mcp.server');
const site = 'https://app.test';
const redirect_uri = 'https://claude.ai/api/mcp/auth_callback';
const verifier = 'v'.repeat(50);
const code_challenge = createHash('sha256').update(verifier).digest('base64url');
const token = (f: Record<string, string>) => auth.exchangeToken(new Request(`${site}/api/oauth/token`, { method: 'POST', body: new URLSearchParams(f).toString() }));
const call = (bearer: string, method: string, params = {}) => handleMcp(new Request(`${site}/api/mcp`, { method: 'POST', headers: { authorization: `Bearer ${bearer}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }));
async function connect(user: string, access: 'read' | 'full') {
  const client = await (await auth.registerClient(new Request(site, { method: 'POST', body: JSON.stringify({ client_name: 'Claude', redirect_uris: [redirect_uri] }) }))).json() as { client_id: string };
  const code = await auth.createGrant(user, { client_id: client.client_id, redirect_uri, code_challenge, access });
  return { client_id: client.client_id, code };
}
const redeem = async (g: { client_id: string; code: string }) => (await token({ grant_type: 'authorization_code', ...g, redirect_uri, code_verifier: verifier })).json() as Promise<{ access_token: string; refresh_token: string; error?: string }>;

describe('connecting an AI', () => {
  beforeEach(() => { store.tables = {}; store.log = []; });

  it('asks for sign-in and points to the sign-in details', async () => {
    const r = await call('nope', 'tools/list');
    expect(r.status).toBe(401);
    expect(r.headers.get('www-authenticate')).toContain(`${site}/.well-known/oauth-protected-resource`);
  });
  it('carries the AI app request to the approval page unchanged', () => {
    const r = auth.startAuthorize(new Request(`${site}/api/oauth/authorize?state=12345678901234567890&client_id=a%2Bb`));
    const packed = new URL(r.headers.get('location')!, site).searchParams.get('request')!.slice(2);
    const q = new URLSearchParams(Buffer.from(packed, 'base64url').toString());
    expect([q.get('state'), q.get('client_id')]).toEqual(['12345678901234567890', 'a+b']);
  });
  it('completes the flow, once per code, and stores no usable token', async () => {
    const g = await connect('user-a', 'read');
    const t = await redeem(g);
    expect(t.access_token).toMatch(/^ait_/);
    expect((await redeem(g)).error).toBe('invalid_grant');
    expect(JSON.stringify(store.tables)).not.toContain(t.access_token);
    expect((await call(t.access_token, 'initialize', { protocolVersion: '2025-06-18' })).status).toBe(200);
  });
  it('refuses a stolen code', async () => {
    const g = await connect('user-a', 'read');
    const r = await token({ grant_type: 'authorization_code', ...g, redirect_uri, code_verifier: 'x'.repeat(50) });
    expect(r.status).toBe(400);
    expect(store.tables['ai_connections']).toHaveLength(0);
  });
  it('renews access and stops working once disconnected', async () => {
    const g = await connect('user-a', 'read');
    const t = await redeem(g);
    const t2 = await (await token({ grant_type: 'refresh_token', client_id: g.client_id, refresh_token: t.refresh_token })).json() as { access_token: string };
    expect((await call(t.access_token, 'ping')).status).toBe(401);
    expect((await call(t2.access_token, 'ping')).status).toBe(200);
    await auth.removeConnection('user-b', String(store.tables['ai_connections']![0]!['id']));
    expect((await call(t2.access_token, 'ping')).status).toBe(200); // another account cannot disconnect it
    await auth.removeConnection('user-a', String(store.tables['ai_connections']![0]!['id']));
    expect((await call(t2.access_token, 'ping')).status).toBe(401);
  });
  it('keeps read-only connections read-only', async () => {
    const t = await redeem(await connect('user-a', 'read'));
    const list = await (await call(t.access_token, 'tools/list')).json() as { result: { tools: { name: string }[] } };
    expect(list.result.tools.map(x => x.name)).not.toContain('send_reply');
    const r = await (await call(t.access_token, 'tools/call', { name: 'create_contact_list', arguments: { name: 'x' } })).json() as { result: { isError?: boolean } };
    expect(r.result.isError).toBe(true);
    expect(store.tables['contact_lists']).toBeUndefined();
  });
  it('limits every tool to the connected account', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const args: Record<string, object> = { get_campaign: { campaign_id: id }, get_conversation: { inbox_id: id, thread_key: 't' }, update_contact: { contact_id: id, notes: 'n' }, label_reply: { reply_id: id, unread: false }, pause_campaign: { campaign_id: id }, send_reply: { inbox_id: id, thread_key: 't', body: 'b' }, add_contacts: { list_id: id, contacts: [{ email: 'a@b.co' }] } };
    for (const [name, t] of Object.entries(tools)) {
      if (['create_contact_list', 'save_campaign_draft', 'launch_campaign'].includes(name)) continue;
      store.log = [];
      await t.run('user-a', t.schema.parse(args[name] ?? {}) as never).catch(() => {});
      expect(store.log.length, name).toBeGreaterThan(0);
      for (const q of store.log) expect(q.filters, `${name} on ${q.table}`).toContainEqual(['user_id', 'user-a']);
    }
  });
});
