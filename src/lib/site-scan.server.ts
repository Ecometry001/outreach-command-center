import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '@/integrations/supabase/client.server';
import { analyzeStore, genericLine, storeName, type ScanProduct } from './site-scan';

const admin = supabaseAdmin as unknown as SupabaseClient;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

type Got = { status: number; text: string; url: string }; // status 0 = could not connect at all, -1 = too slow (retry later)
async function get(url: string, ms = 8000): Promise<Got> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: 'follow', headers: { 'user-agent': UA, accept: 'text/html,application/json', 'accept-language': 'en-US,en;q=0.9' } });
    return { status: res.status, text: res.ok ? (await res.text()).slice(0, 600_000) : '', url: res.url || url };
  } catch (e) { return { status: controller.signal.aborted || (e instanceof Error && e.name === 'AbortError') ? -1 : 0, text: '', url }; } finally { clearTimeout(timer); }
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const FREE_MAIL = /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|aol|qq|163|126|yeah|sina|foxmail|proton|protonmail|gmx|mail|yandex|zoho)\./i;

const hostOf = (c: { website?: string | null; email: string }) => {
  const d = c.email.split('@')[1] ?? '';
  return (c.website || (FREE_MAIL.test(d) ? '' : d)).replace(/^https?:\/\//i, '').replace(/\/.*$/, '').trim().toLowerCase();
};

type Contact = { id: string; user_id: string; list_id: string; company: string; website: string; email: string; custom_fields: Record<string, string> | null };

const BLOCKED = new Set([403, 429, 430, 503]);
// Shopify/Cloudflare answers for a store that is closed, unpaid or broken (402 payment required, 423 locked, 52x/530 origin down): not worth emailing.
const DEAD = new Set([402, 404, 410, 423, 521, 523, 525, 526, 530]);
const isAds = (c: { custom_fields: Record<string, string> | null }) => /ad library/i.test(c.custom_fields?.['source'] ?? '');

/** The site through the scraping service, when the store blocks our server. */
async function viaProxy(url: string): Promise<Got | null> {
  const { proxied } = await import('./extractor.server');
  const r = await proxied(url, 12000).catch(() => null);
  return r ? { status: r.status, text: r.html, url: r.url } : null;
}

/** Returns { blocked } when the site answered but blocked us (try again later), so we never call a live store "down" by mistake. */
export async function scanContact(c: Contact) {
  const fields = c.custom_fields ?? {};
  const emailDomain = c.email.split('@')[1] ?? '';
  const host = (c.website || (FREE_MAIL.test(emailDomain) ? '' : emailDomain)).replace(/^https?:\/\//i, '').replace(/\/.*$/, '').trim().toLowerCase();
  const company = c.company.trim() || host.replace(/^www\./, '').split('.')[0] || '';
  const done = (r: ReturnType<typeof analyzeStore>) => ({ ...r, custom: fieldsFor(fields, r) });
  if (!host) return done({ ...analyzeStore({ company, homeHtml: null, products: null }), skip: 'no website' });
  // Home page and product list at the same time: about twice as fast as one after the other.
  const guess = get(`https://${host}/products.json?limit=60`, 6000);
  let home = await get(`https://${host}`, 6000);
  if (home.status !== 200 && !BLOCKED.has(home.status) && home.status !== -1 && !host.startsWith('www.')) { const alt = await get(`https://www.${host}`, 6000); if (alt.status === 200 || home.status === 0) home = alt; }
  let proxy = false;
  if (BLOCKED.has(home.status) || home.status === -1) {
    const p = await viaProxy(`https://${host}`);
    if (p && p.status === 200) { home = p; proxy = true; }
  }
  if (home.status === 0 || DEAD.has(home.status)) return done(analyzeStore({ company, homeHtml: null, products: null }));
  if (home.status !== 200) return { blocked: home.status };
  const base = new URL(home.url.startsWith('http') ? home.url : `https://${host}`).origin;
  let json = await guess;
  if (json.status !== 200 && base !== `https://${host}`) json = await get(`${base}/products.json?limit=60`, 6000);
  if (json.status !== 200 && (BLOCKED.has(json.status) || proxy)) json = (await viaProxy(`${base}/products.json?limit=60`)) ?? json;
  let products: ScanProduct[] | null = null;
  try { products = json.status === 200 ? ((JSON.parse(json.text) as { products?: ScanProduct[] }).products ?? null) : null; } catch { products = null; }
  let productHtml: string | null = null;
  const first = products?.find(p => p.handle);
  if (first && !proxy) { const page = await get(`${base}/products/${first.handle}`, 5000); productHtml = page.status === 200 ? page.text : null; }
  return done(analyzeStore({ company, homeHtml: home.text, homeUrl: home.url, products, productHtml, fields }));
}

function fieldsFor(fields: Record<string, string>, r: ReturnType<typeof analyzeStore>) {
  const f = r.facts;
  return {
      ...fields,
      scan_at: new Date().toISOString(),
      scan_skip: r.skip,
      scan_line: r.line,
      scan_store: r.store,
      scan_product: r.product,
      scan_item: r.item,
      scan_gaps: r.gaps.join(' | '),
      scan_facts: r.skip ? '' : `${f.products} products · video ${f.video ? 'yes' : 'no'} · IG ${f.instagram ? 'yes' : 'no'} · TikTok ${f.tiktok ? 'yes' : 'no'} · FB ${f.facebook ? 'yes' : 'no'} · reviews ${f.reviews ? 'yes' : 'no'} · blog ${f.blog ? 'yes' : 'no'} · ads ${f.ads ? 'yes' : 'no'} · design ${r.design.length ? 'weak' : 'ok'}`,
      scan_variant: r.variant,
      scan_design: r.design.join(' | '),
      scan_tries: '',
  };
}

async function skipListFor(db: SupabaseClient, userId: string, listId: string) {
  const { data: list } = await db.from('contact_lists').select('name').eq('id', listId).single();
  const name = `${(list as { name: string } | null)?.name ?? 'List'} — skipped by scan`;
  const { data: found } = await db.from('contact_lists').select('id').eq('user_id', userId).eq('name', name).order('created_at').limit(1);
  if (found?.length) return (found[0] as { id: string }).id;
  const { data: made, error } = await db.from('contact_lists').insert({ user_id: userId, name }).select('id').single();
  if (error) throw new Error(error.message);
  return (made as { id: string }).id;
}

/** Scans unscanned active contacts. listId = one list (button); null = every list of a campaign that hasn't started yet (background job). */
export async function scanSites(db: SupabaseClient, opts: { userId?: string; listId?: string | null; budgetMs: number; batch?: number; concurrency?: number }) {
  const seen = new Set<string>();
  const started = Date.now();
  let listIds: string[] = [];
  const pre: string[] = [];
  if (!opts.listId) { const { refreshStats } = await import('./stats-cache.server'); const st = await refreshStats(db, 20000).catch(() => []); if (st.length) pre.push(...st); }
  if (!opts.listId) { const { checkAndNotify } = await import('./notify.server'); const n = await checkAndNotify(db).catch(() => null); if (n && 'log' in n && n.log.length) pre.push(...n.log); }
  if (!opts.listId) { // personal notes to new stores come first: they feed a live campaign
    const { writePersonal } = await import('./personal-email.server');
    const w = await writePersonal(db, Math.min(opts.budgetMs - 4000, 34000), 12).catch(() => null);
    if (w?.done) pre.push(`wrote ${w.ok} personal emails (${w.done - w.ok} skipped)`);
    if (Date.now() - started > opts.budgetMs - 6000) return { scanned: 0, skipped: 0, remaining: 0, log: pre };
  }
  if (opts.listId) listIds = [opts.listId];
  else {
    // Lists of campaigns not started yet, plus running campaigns whose email uses {{scan_line}} (those send to each store as soon as it is scanned).
    const { data } = await admin.from('campaign_lists').select('list_id, campaigns!inner(state, campaign_steps(position, body))').in('campaigns.state', ['draft', 'active', 'paused']);
    type Row = { list_id: string; campaigns: { state: string; campaign_steps: { position: number; body: string }[] } };
    listIds = [...new Set(((data ?? []) as unknown as Row[]).filter(r => r.campaigns.state === 'draft' || r.campaigns.campaign_steps.some(st => st.position === 0 && st.body.includes('scan_line'))).map(r => r.list_id))];
  }
  if (!listIds.length) {
    // Nothing new to scan: spend the time on the store error check instead.
    const log: string[] = [];
    if (!opts.listId) {
      const e = await errorScan(db, opts.budgetMs - (Date.now() - started) - 2000).catch(() => null); if (e?.done) log.push(`error-checked ${e.done} stores`);
    }
    return { scanned: 0, skipped: 0, remaining: 0, log };
  }
  let scanned = 0, skipped = 0;
  const log: string[] = [];
  const skipLists = new Map<string, Promise<string>>(); // shared promise = only one skip list is ever made per list
  // A launched campaign parks stores that aren't scanned yet; release each one the moment its personal line is ready, or stop it if the store was skipped.
  const release = async (contactId: string, ready: boolean, why = '') => {
    const soon = new Date(Date.now() + 86_400_000).toISOString();
    if (ready) await admin.from('enrollments').update({ due_at: new Date().toISOString() }).eq('contact_id', contactId).eq('status', 'pending').eq('step_position', 0).gt('due_at', soon);
    else await admin.from('enrollments').update({ status: 'stopped', error_message: `Not sent: store skipped by scan (${why || 'no personal line'})` }).eq('contact_id', contactId).eq('status', 'pending').eq('step_position', 0);
  };
  // A pool of workers: each picks the next store as soon as it finishes one, so one slow site never holds up the rest.
  const queue: Contact[] = [];
  let exhausted = false;
  let refilling: Promise<void> | null = null;
  const refill = async () => {
    let q = db.from('contacts').select('id,user_id,list_id,company,website,email,custom_fields').in('list_id', listIds).eq('status', 'active').is('custom_fields->>scan_at', null).order('custom_fields->>scan_tries', { ascending: true, nullsFirst: true }).limit(80 + seen.size);
    if (opts.userId) q = q.eq('user_id', opts.userId);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    const rows = ((data ?? []) as Contact[]).filter(r => !seen.has(r.id));
    rows.forEach(r => seen.add(r.id));
    queue.push(...rows);
    if (!rows.length) exhausted = true;
  };
  const handle = async (c: Contact) => {
      try {
        const r = await scanContact(c);
        if ('blocked' in r) {
          const tries = Number(c.custom_fields?.['scan_tries'] ?? 0) + 1;
          const custom: Record<string, string> = { ...(c.custom_fields ?? {}), scan_tries: String(tries), scan_error: `website answered ${r.blocked}` };
          const patch: Record<string, unknown> = { custom_fields: custom };
          if (tries >= 3) {
            // Couldn't read the site (it blocks bots or kept timing out): still email them, with the normal message.
            Object.assign(custom, { scan_at: new Date().toISOString(), scan_skip: '', scan_line: genericLine(c.company ?? '', hostOf(c), isAds(c)), scan_variant: isAds(c) ? 'A' : 'B', scan_store: storeName(c.company ?? '', hostOf(c)), scan_item: 'products', scan_generic: 'could not read site' });
          }
          await db.from('contacts').update(patch).eq('id', c.id);
          if (tries >= 3) await release(c.id, true);
          return;
        }
        if (r.skip === 'no website') {
          // No website to read: still email them, with the normal message.
          const name = (c.company ?? '').trim() ? storeName(c.company, '') : 'your store';
          await db.from('contacts').update({ custom_fields: { ...r.custom, scan_skip: '', scan_line: genericLine(c.company ?? '', '', isAds(c)), scan_variant: isAds(c) ? 'A' : 'B', scan_store: name, scan_item: 'products', scan_generic: 'no website' } }).eq('id', c.id);
          await release(c.id, true);
          scanned++;
          return;
        }
        const patch: Record<string, unknown> = { custom_fields: r.custom };
        if (r.skip) {
          const key = c.user_id + c.list_id;
          if (!skipLists.has(key)) skipLists.set(key, skipListFor(db, c.user_id, c.list_id));
          patch['list_id'] = await skipLists.get(key);
          skipped++;
        }
        await db.from('contacts').update(patch).eq('id', c.id);
        await release(c.id, !r.skip && !!r.line, r.skip);
        scanned++;
      } catch (e) {
        await db.from('contacts').update({ custom_fields: { ...(c.custom_fields ?? {}), scan_at: new Date().toISOString(), scan_skip: '', scan_line: genericLine(c.company ?? '', hostOf(c), isAds(c)), scan_variant: isAds(c) ? 'A' : 'B', scan_store: storeName(c.company ?? '', hostOf(c)), scan_item: 'products', scan_generic: 'scan failed', scan_error: e instanceof Error ? e.message.slice(0, 200) : 'scan failed' } }).eq('id', c.id);
        await release(c.id, true);
      }
  };
  const stopAt = started + Math.max(5000, opts.budgetMs - 12000); // leave time for the last stores to finish
  const worker = async () => {
    while (Date.now() < stopAt) {
      if (!queue.length) {
        if (exhausted) return;
        await (refilling ??= refill().finally(() => { refilling = null; }));
        continue;
      }
      await handle(queue.shift()!);
    }
  };
  await Promise.all(Array.from({ length: opts.concurrency ?? 24 }, worker));
  let rq = db.from('contacts').select('id', { count: 'exact', head: true }).in('list_id', listIds).eq('status', 'active').is('custom_fields->>scan_at', null);
  if (opts.userId) rq = rq.eq('user_id', opts.userId);
  const { count } = await rq;
  if (scanned) log.push(`scanned ${scanned} stores (${skipped} skipped: site down, locked or no products)`);
  const left = opts.budgetMs - (Date.now() - started) - 2000;
  const left2 = opts.budgetMs - (Date.now() - started) - 2000;
  if (!opts.listId && left2 > 9000) { const e = await errorScan(db, left2).catch(() => null); if (e?.done) log.push(`error-checked ${e.done} stores`); }
  return { scanned, skipped, remaining: count ?? 0, log };
}

export const scanAdmin = admin;

/** Error check for stores marked err_want=1: home page + product list, results in err_list / err_count. */
export async function errorScan(db: SupabaseClient, budgetMs: number, concurrency = 20, offset = 0) {
  const { storeErrors } = await import('./store-errors');
  const stop = Date.now() + budgetMs; let done = 0; const seen = new Set<string>();
  while (Date.now() < stop - 6000) {
    const { data } = await db.from('contacts').select('id,user_id,list_id,company,website,email,custom_fields').eq('custom_fields->>err_want', '1').is('custom_fields->>err_at', null).range(offset, offset + concurrency * 2 + seen.size);
    const batch = ((data ?? []) as unknown as Contact[]).filter(c => !seen.has(c.id)).slice(0, concurrency * 2);
    if (!batch.length) break;
    batch.forEach(c => seen.add(c.id));
    await Promise.all(batch.map(async c => {
      const host = hostOf(c);
      let errs: { key: string; text: string }[] = []; let note = '';
      if (host) {
        const [h0, j] = await Promise.all([get(`https://${host}`, 7000), get(`https://${host}/products.json?limit=60`, 7000)]);
        let h = h0;
        if (BLOCKED.has(h.status) || h.status === -1) h = (await viaProxy(`https://${host}`)) ?? h;
        let prods: unknown[] | null = null;
        try { prods = j.status === 200 ? ((JSON.parse(j.text) as { products?: unknown[] }).products ?? null) : null; } catch { prods = null; }
        if (h.status === 200) errs = storeErrors(h.text, prods as never); else note = `site ${h.status}`;
      } else note = 'no website';
      const custom = { ...(c.custom_fields ?? {}), err_at: new Date().toISOString(), err_count: String(errs.length), err_keys: errs.map(e => e.key).join(','), err_list: errs.map(e => e.text).join(' || '), err_note: note };
      await db.from('contacts').update({ custom_fields: custom }).eq('id', c.id);
      done++;
    }));
  }
  return { done };
}
