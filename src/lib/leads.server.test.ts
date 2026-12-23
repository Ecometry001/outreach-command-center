import { gzipSync } from 'node:zlib';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const db: Record<string, Row[]> = {};
/** Tiny stand-in for the database: just enough of the query builder for this module. */
function table(name: string) {
  const rows = (db[name] ??= []);
  let keep: ((r: Row) => boolean)[] = [], act: 'read' | 'update' = 'read', change: Row = {}, one = false, out: Row[] | null = null;
  const q: Record<string, unknown> = {};
  const add = (f: (r: Row) => boolean) => { keep.push(f); return q; };
  Object.assign(q, {
    select: () => q, order: () => q, limit: () => q, single: () => { one = true; return q; },
    eq: (k: string, v: unknown) => add(r => r[k] === v), in: (k: string, v: unknown[]) => add(r => v.includes(r[k])),
    lt: (k: string, v: string) => add(r => String(r[k]) < v),
    update: (v: Row) => { act = 'update'; change = v; return q; },
    upsert: (v: Row | Row[]) => { out = [v].flat().filter(n => name !== 'contacts' || !rows.some(r => r['email'] === n['email'])); rows.push(...out.map(r => ({ id: String(rows.length), ...r }))); return q; },
    then: (ok: (v: unknown) => unknown) => { const hit = out ?? rows.filter(r => keep.every(f => f(r))); if (act === 'update') hit.forEach(r => Object.assign(r, structuredClone(change))); return Promise.resolve({ data: one ? hit[0] : structuredClone(hit), error: null }).then(ok); },
  });
  return q;
}
vi.mock('@/integrations/supabase/client.server', () => ({ supabaseAdmin: { from: table } }));
import { advanceSearch, pace } from './leads.server';

const names = ['gold', 'rose', 'dup', 'stop', 'uk', 'mugs', 'nomail', 'app', 'extra'];
const line = (n: string) => `com,myshopify,${n})/ 2026 ${JSON.stringify({ url: `https://${n}.myshopify.com/products/earrings`, status: '301', redirect: `https://${n}.com/products/earrings` })}`;
const gz = gzipSync(names.map(line).join('\n'));
const idx = Array.from({ length: 400 }, (_, i) => `${i < 200 ? 'com,aaa' : 'com,zzz'}${String(i).padStart(4, '0')})/ 2026\tcdx-00001.gz\t${i}\t9\t${i}`);
idx.splice(200, 0, `com,myshopify,a)/ 2026\tcdx-00110.gz\t100\t${gz.length}\t1`);
const cluster = idx.join('\n');
let block = false, flaky = false;
beforeEach(() => {
  pace.gapMs = 1;
  block = false;
  for (const k of Object.keys(db)) delete db[k];
  db['lead_searches'] = [{ id: 's', user_id: 'u', list_id: 'l', keywords: ['earring'], country: 'US', target: 10, found: 0, checked: 0, blocked: 0, state: {}, status: 'running', locked_until: '2020' }];
  db['contacts'] = [{ id: 'x', user_id: 'u', list_id: 'old', email: 'hi@dup.com' }];
  db['suppressions'] = [{ user_id: 'u', value: 'hi@stop.com' }];
  vi.stubGlobal('fetch', async (url: string, init?: { headers?: Record<string, string> }) => {
    const u = new URL(url), site = u.hostname.replace('.com', '');
    if (u.hostname === 'data.commoncrawl.org') {
      if (u.pathname.endsWith('index.html')) return new Response('<a>CC-MAIN-2026-47</a> <a>CC-MAIN-2026-51</a> <a>CC-MAIN-2025-08</a>');
      if (flaky && u.pathname.endsWith('.gz')) { flaky = false; throw new Error('timeout'); }
      const [a, b] = init!.headers!['range']!.replace('bytes=', '').split('-').map(Number) as [number, number];
      if (u.pathname.endsWith('cluster.idx')) return new Response(cluster.slice(a, b + 1), { status: 206, headers: { 'content-range': `bytes ${a}-${b}/${cluster.length}` } });
      expect([a, b]).toEqual([100, 99 + gz.length]);
      return new Response(new Uint8Array(gz), { status: 206 });
    }
    if (u.hostname === 'cloudflare-dns.com') return Response.json({ Status: 0, Answer: [{ type: 15, data: '1 mail.x.com.' }] });
    if (block) return new Response('', { status: 429 });
    if (u.pathname === '/meta.json') return Response.json({ name: site, country: site === 'uk' ? 'GB' : 'US', published_products_count: 9 });
    if (u.pathname === '/products.json') return Response.json({ products: [{ title: site === 'mugs' ? 'Big mug' : 'Silver earrings' }] });
    if (u.pathname === '/policies/contact-information') return new Response(site === 'nomail' ? 'none' : site === 'app' ? 'help@shopify.com' : `Email: hi@${site}.com`);
    return new Response('', { status: 404 });
  });
});

describe('a search', () => {
  it('saves only new, fitting stores and finishes', async () => {
    await advanceSearch('s', 5000);
    const s = db['lead_searches']![0]!;
    expect(db['contacts']!.filter(c => c['list_id'] === 'l').map(c => c['email']).sort()).toEqual(['hi@extra.com', 'hi@gold.com', 'hi@rose.com']);
    expect(s).toMatchObject({ status: 'done', found: 3, checked: 9 });
    expect(db['lead_source']![0]).toMatchObject({ id: 'CC-MAIN-2026-51', blocks: [['cdx-00110.gz', 100, gz.length]] });
  });
  it('never goes past the number asked for', async () => {
    db['lead_searches']![0]!['target'] = 2;
    await advanceSearch('s', 5000);
    expect(db['contacts']!.filter(c => c['list_id'] === 'l')).toHaveLength(2);
    expect(db['lead_searches']![0]).toMatchObject({ status: 'done', found: 2 });
  });
  it('does nothing while another run holds it, or once stopped', async () => {
    db['lead_searches']![0]!['locked_until'] = '2999'; await advanceSearch('s', 5000);
    Object.assign(db['lead_searches']![0]!, { locked_until: '2020', status: 'stopped' }); await advanceSearch('s', 5000);
    expect(db['contacts']).toHaveLength(1);
  });
  it('tries again when a read fails', async () => { flaky = true; await advanceSearch('s', 5000); expect(db['lead_searches']![0]).toMatchObject({ status: 'done', found: 3 }); });
  it('pauses when asked to slow down, then carries on without losing a store', async () => {
    block = true; await advanceSearch('s', 5000);
    const s = db['lead_searches']![0]!;
    expect(s).toMatchObject({ found: 0, checked: 0, status: 'running' });
    expect(Date.parse(String(s['locked_until']))).toBeGreaterThan(Date.now() + 20_000);
    expect((s['state'] as { queue: unknown[] }).queue).toHaveLength(9);
    block = false; s['locked_until'] = '2020'; await advanceSearch('s', 5000);
    expect(s).toMatchObject({ status: 'done', found: 3, checked: 9 });
  });
});
