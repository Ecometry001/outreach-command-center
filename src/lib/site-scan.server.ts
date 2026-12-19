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

/** Returns null when the site answered but blocked us (try again later), so we never call a live store "down" by mistake. */
export async function scanContact(c: Contact) {
  const fields = c.custom_fields ?? {};
  const emailDomain = c.email.split('@')[1] ?? '';
  const host = (c.website || (FREE_MAIL.test(emailDomain) ? '' : emailDomain)).replace(/^https?:\/\//i, '').replace(/\/.*$/, '').trim().toLowerCase();
  const company = c.company.trim() || host.replace(/^www\./, '').split('.')[0] || '';
  const done = (r: ReturnType<typeof analyzeStore>) => ({ ...r, custom: fieldsFor(fields, r) });
  if (!host) return done({ ...analyzeStore({ company, homeHtml: null, products: null }), skip: 'no website' });
  let home = await get(`https://${host}`);
  if (home.status !== 200 && !host.startsWith('www.')) { await sleep(800); const alt = await get(`https://www.${host}`); if (alt.status === 200 || home.status === 0) home = alt; }
  if (home.status !== 200 && home.status !== 0 && home.status !== 404 && home.status !== 410) { await sleep(1500); home = await get(`https://${host}`); }
  if (home.status === 0 || home.status === 404 || home.status === 410) return done(analyzeStore({ company, homeHtml: null, products: null }));
  if (home.status !== 200) return { blocked: home.status };
  let products: ScanProduct[] | null = null;
  let productHtml: string | null = null;
  const base = new URL(home.url).origin;
  const json = await get(`${base}/products.json?limit=60`, 7000);
  try { products = json.status === 200 ? ((JSON.parse(json.text) as { products?: ScanProduct[] }).products ?? null) : null; } catch { products = null; }
  const first = products?.find(p => p.handle);
  if (first) { const page = await get(`${base}/products/${first.handle}`, 7000); productHtml = page.status === 200 ? page.text : null; }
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
      scan_facts: r.skip ? '' : `${f.products} products · video ${f.video ? 'yes' : 'no'} · IG ${f.instagram ? 'yes' : 'no'} · TikTok ${f.tiktok ? 'yes' : 'no'} · FB ${f.facebook ? 'yes' : 'no'} · reviews ${f.reviews ? 'yes' : 'no'} · blog ${f.blog ? 'yes' : 'no'}`,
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
export async function scanSites(db: SupabaseClient, opts: { userId?: string; listId?: string | null; budgetMs: number; batch?: number }) {
  const seen = new Set<string>();
  const started = Date.now();
  let listIds: string[] = [];
  if (opts.listId) listIds = [opts.listId];
  else {
    // Lists of campaigns not started yet, plus running campaigns whose email uses {{scan_line}} (those send to each store as soon as it is scanned).
    const { data } = await admin.from('campaign_lists').select('list_id, campaigns!inner(state, campaign_steps(position, body))').in('campaigns.state', ['draft', 'active', 'paused']);
    type Row = { list_id: string; campaigns: { state: string; campaign_steps: { position: number; body: string }[] } };
    listIds = [...new Set(((data ?? []) as unknown as Row[]).filter(r => r.campaigns.state === 'draft' || r.campaigns.campaign_steps.some(st => st.position === 0 && st.body.includes('scan_line'))).map(r => r.list_id))];
  }
  if (!listIds.length) return { scanned: 0, skipped: 0, remaining: 0, log: [] as string[] };
  let scanned = 0, skipped = 0;
  const log: string[] = [];
  const skipLists = new Map<string, Promise<string>>(); // shared promise = only one skip list is ever made per list
  // A launched campaign parks stores that aren't scanned yet; release each one the moment its personal line is ready, or stop it if the store was skipped.
  const release = async (contactId: string, ready: boolean, why = '') => {
    const soon = new Date(Date.now() + 86_400_000).toISOString();
    if (ready) await admin.from('enrollments').update({ due_at: new Date().toISOString() }).eq('contact_id', contactId).eq('status', 'pending').eq('step_position', 0).gt('due_at', soon);
    else await admin.from('enrollments').update({ status: 'stopped', error_message: `Not sent: store skipped by scan (${why || 'no personal line'})` }).eq('contact_id', contactId).eq('status', 'pending').eq('step_position', 0);
  };
  while (Date.now() - started < opts.budgetMs) {
    let q = db.from('contacts').select('id,user_id,list_id,company,website,email,custom_fields').in('list_id', listIds).eq('status', 'active').is('custom_fields->>scan_at', null).order('custom_fields->>scan_tries', { ascending: true, nullsFirst: true }).limit((opts.batch ?? 8) + seen.size);
    if (opts.userId) q = q.eq('user_id', opts.userId);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    const rows = ((data ?? []) as Contact[]).filter(r => !seen.has(r.id));
    if (!rows.length) break;
    rows.forEach(r => seen.add(r.id));
    await Promise.all(rows.map(async c => {
      try {
        const r = await scanContact(c);
        if ('blocked' in r) {
          const tries = Number(c.custom_fields?.['scan_tries'] ?? 0) + 1;
          const custom: Record<string, string> = { ...(c.custom_fields ?? {}), scan_tries: String(tries), scan_error: `website answered ${r.blocked}` };
          const patch: Record<string, unknown> = { custom_fields: custom };
          if (tries >= 3) {
            // Couldn't read the site (it blocks bots or kept timing out): still email them, with the normal message.
            Object.assign(custom, { scan_at: new Date().toISOString(), scan_skip: '', scan_line: genericLine(c.company ?? '', hostOf(c)), scan_store: storeName(c.company ?? '', hostOf(c)), scan_item: 'products', scan_generic: 'could not read site' });
          }
          await db.from('contacts').update(patch).eq('id', c.id);
          if (tries >= 3) await release(c.id, true);
          return;
        }
        if (r.skip === 'no website') {
          // No website to read: still email them, with the normal message.
          const name = (c.company ?? '').trim() ? storeName(c.company, '') : 'your store';
          await db.from('contacts').update({ custom_fields: { ...r.custom, scan_skip: '', scan_line: genericLine(c.company ?? '', ''), scan_store: name, scan_item: 'products', scan_generic: 'no website' } }).eq('id', c.id);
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
        await db.from('contacts').update({ custom_fields: { ...(c.custom_fields ?? {}), scan_at: new Date().toISOString(), scan_skip: '', scan_line: genericLine(c.company ?? '', hostOf(c)), scan_store: storeName(c.company ?? '', hostOf(c)), scan_item: 'products', scan_generic: 'scan failed', scan_error: e instanceof Error ? e.message.slice(0, 200) : 'scan failed' } }).eq('id', c.id);
        await release(c.id, true);
      }
    }));
  }
  let rq = db.from('contacts').select('id', { count: 'exact', head: true }).in('list_id', listIds).eq('status', 'active').is('custom_fields->>scan_at', null);
  if (opts.userId) rq = rq.eq('user_id', opts.userId);
  const { count } = await rq;
  if (scanned) log.push(`scanned ${scanned} stores (${skipped} skipped: site down, locked or no products)`);
  return { scanned, skipped, remaining: count ?? 0, log };
}

export const scanAdmin = admin;
