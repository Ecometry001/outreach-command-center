// Server-only: "Find leads". Finds Shopify stores in Common Crawl's public web index (only the store's web address is
// taken from there), then opens each store's own public pages to read its details and its published contact email.
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '@/integrations/supabase/client.server';
import { findEmails, findPhones, findSocials, rankEmails, type Found } from './extractor';
import { candidatesFrom, sellsNiche, shuffle, type Candidate } from './leads';
import { quickCheck } from './verify-rules';

const admin = supabaseAdmin as unknown as SupabaseClient;
const INDEX = 'https://data.commoncrawl.org/cc-index/collections';
const INDEX_UA = 'EcomertryOutreacherPro/1.0 (+https://ecometryoutreacher-pro.lovable.app)';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const PREFIX = 'com,myshopify,';
export const MAX_PER_DAY = 5;

type Block = [file: string, offset: number, length: number];
type State = { crawl?: string; order?: number[]; queue?: Candidate[]; retry?: boolean };
type Search = { id: string; user_id: string; list_id: string | null; keywords: string[]; country: string; target: number; found: number; checked: number; blocked: number; state: State };

async function part(crawl: string, file: string, from: number, to: number) {
  const res = await fetch(`${INDEX}/${crawl}/indexes/${file}`, { headers: { range: `bytes=${from}-${to}`, 'user-agent': INDEX_UA }, signal: AbortSignal.timeout(15000) });
  if (res.status !== 206) { await res.body?.cancel(); throw new Error(`store directory answered ${res.status}`); }
  return res;
}

/** Where the Shopify stores sit inside one month's index: a few small reads, then remembered for a month. */
async function locate(crawl: string): Promise<Block[]> {
  const head = await part(crawl, 'cluster.idx', 0, 10);
  await head.arrayBuffer();
  const size = Number(head.headers.get('content-range')?.split('/')[1] ?? 0);
  if (!size) throw new Error('store directory could not be read');
  let lo = 0, hi = size;
  while (hi - lo > 4000) {
    const mid = Math.floor((lo + hi) / 2);
    const line = (await (await part(crawl, 'cluster.idx', mid, mid + 3000)).text()).split('\n')[1] ?? '';
    if (line < PREFIX) lo = mid; else hi = mid;
  }
  const text = await (await part(crawl, 'cluster.idx', lo, Math.min(size - 1, lo + 80_000))).text();
  return text.split('\n').filter(l => l.startsWith(PREFIX)).map(l => l.split('\t')).filter(f => f.length >= 4).map(f => [f[1]!, Number(f[2]), Number(f[3])] as Block);
}

async function blocksFor(crawl?: string): Promise<{ crawl: string; blocks: Block[] }> {
  let q = admin.from('lead_source').select('id,blocks,updated_at').order('updated_at', { ascending: false }).limit(1);
  if (crawl) q = q.eq('id', crawl);
  const { data } = await q;
  const saved = data?.[0] as { id: string; blocks: Block[]; updated_at: string } | undefined;
  if (saved && (crawl || Date.now() - Date.parse(saved.updated_at) < 30 * 86_400_000)) return { crawl: saved.id, blocks: saved.blocks };
  try {
    const list = await (await fetch('https://index.commoncrawl.org/collinfo.json', { headers: { 'user-agent': INDEX_UA }, signal: AbortSignal.timeout(8000) })).json().catch(() => []) as { id: string }[];
    const id = crawl ?? list[0]?.id ?? 'CC-MAIN-2026-51';
    const blocks = await locate(id);
    if (!blocks.length) throw new Error('store directory is empty');
    await admin.from('lead_source').upsert({ id, blocks, updated_at: new Date().toISOString() });
    return { crawl: id, blocks };
  } catch (e) { if (saved) return { crawl: saved.id, blocks: saved.blocks }; throw e; }
}

async function readBlock(crawl: string, [file, offset, length]: Block) {
  const res = await part(crawl, file, offset, offset + length - 1);
  return new Response(res.body!.pipeThrough(new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)).text();
}

const BLOCKED = new Set([403, 429, 430, 503]);
async function get(url: string, ms = 7000) {
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(ms), headers: { 'user-agent': UA, accept: 'text/html,application/json;q=0.9,*/*;q=0.8', 'accept-language': 'en-US,en;q=0.9' } });
    if (!res.ok) { await res.body?.cancel(); return { status: res.status, text: '', url: res.url || url }; }
    return { status: res.status, text: (await res.text()).slice(0, 900_000), url: res.url || url };
  } catch { return { status: 0, text: '', url }; }
}

const mailOk = new Map<string, boolean>();
async function takesMail(domain: string) {
  if (mailOk.has(domain)) return mailOk.get(domain)!;
  try {
    const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=MX`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(5000) });
    const j = await res.json() as { Status: number; Answer?: { type: number; data: string }[] };
    const ok = j.Status === 0 && !!j.Answer?.some(a => a.type === 15 && !/^\d+\s+\.?$/.test(a.data));
    if (mailOk.size > 5000) mailOk.clear();
    mailOk.set(domain, ok);
    return ok;
  } catch { return false; }
}

export type Lead = { email: string; company: string; website: string; phone: string; country: string; products: number; instagram: string };

/** Opens one store. 'blocked' = the store refused our server; null = not a fit or no usable email. */
export async function readStore(c: Candidate, want: { keywords: string[]; country: string }): Promise<Lead | 'blocked' | null> {
  const base = `https://${c.site}`;
  const meta = await get(`${base}/meta.json`);
  if (BLOCKED.has(meta.status)) return 'blocked';
  let m: { name?: string; country?: string; description?: string | null; published_products_count?: number };
  try { m = JSON.parse(meta.text); } catch { return null; }
  if (!m?.name || !m.published_products_count) return null;
  if (want.country && m.country !== want.country) return null;
  if (want.keywords.length) {
    const list = await get(`${base}/products.json?limit=40`);
    if (BLOCKED.has(list.status)) return 'blocked';
    let titles: string[];
    try { titles = (JSON.parse(list.text) as { products: { title: string; product_type?: string }[] }).products.map(p => `${p.title} ${p.product_type ?? ''}`); } catch { return null; }
    if (!sellsNiche(titles, `${m.name} ${m.description ?? ''}`, want.keywords)) return null;
  }
  const pages = await Promise.all(['/', '/policies/contact-information', '/pages/contact', '/policies/privacy-policy'].map(p => get(base + p)));
  if (/\/password\b/.test(pages[0]!.url)) return null; // not open yet
  const found = new Map<string, Found>();
  const phones: string[] = [];
  for (const [i, page] of pages.entries()) {
    if (page.status !== 200) continue;
    const path = ['/', '/policies/contact-information', '/pages/contact', '/policies/privacy-policy'][i]!;
    for (const { email, how } of findEmails(page.text)) {
      const f = found.get(email) ?? { value: email, pages: [], how: [] };
      if (!f.pages.includes(path)) f.pages.push(path);
      f.how.push(how);
      found.set(email, f);
    }
    phones.push(...findPhones(page.text));
  }
  // Only an address the store itself publishes: on its own domain, or shown on its contact/policy pages.
  const good = rankEmails(found, c.site).filter(e => !e.noReply && (e.sameSite || e.pages.some(p => p !== '/')) && !/@(.*\.)?(shopify|myshopify|judge|klaviyo|loox|google|facebook)\./i.test(e.email));
  for (const e of good.slice(0, 3)) {
    const bad = quickCheck(e.email);
    if ((bad && bad !== 'role') || !(await takesMail(e.email.split('@')[1]!))) continue;
    return { email: e.email, company: m.name.slice(0, 300), website: base, phone: phones[0] ?? '', country: m.country ?? '', products: m.published_products_count, instagram: findSocials(pages[0]!.text)['Instagram'] ?? '' };
  }
  return pages.every(p => BLOCKED.has(p.status)) ? 'blocked' : null;
}

/** Moves one search forward for up to budgetMs. Safe to call from the page and the background job at the same time. */
export async function advanceSearch(id: string, budgetMs: number) {
  const now = new Date();
  const { data: got } = await admin.from('lead_searches').update({ locked_until: new Date(now.getTime() + budgetMs + 25_000).toISOString() }).eq('id', id).eq('status', 'running').lt('locked_until', now.toISOString()).select('*');
  const s = got?.[0] as Search | undefined;
  if (!s) return;
  const stopAt = Date.now() + budgetMs;
  const patch: Record<string, unknown> = {};
  try {
    if (!s.list_id) { patch['status'] = 'stopped'; patch['note'] = 'The list was deleted, so the search stopped.'; return; }
    const { crawl, blocks } = await blocksFor(s.state.crawl);
    const order = s.state.order ?? shuffle(blocks.length);
    const queue = s.state.queue ?? [];
    let { found, checked, blocked } = s;
    let inFlight = 0, blockedRow = 0;

    const refill = async () => {
      while (queue.length < 12 && order.length && Date.now() < stopAt) {
        const fresh = candidatesFrom(await readBlock(crawl, blocks[order[0]!]!), s.keywords);
        order.shift();
        if (!fresh.length) continue;
        const known = new Set<string>();
        const sites = fresh.map(c => c.site);
        for (let i = 0; i < sites.length; i += 100) {
          const { data } = await admin.from('contacts').select('website').eq('list_id', s.list_id!).in('website', sites.slice(i, i + 100).map(x => `https://${x}`));
          for (const r of (data ?? []) as { website: string }[]) known.add(r.website.replace(/^https:\/\//, ''));
        }
        queue.push(...fresh.filter(c => !known.has(c.site)));
      }
    };
    /** Saves a lead unless this account already has the address, or it bounced / asked not to be contacted. */
    const save = async (l: Lead) => {
      const domain = l.email.split('@')[1]!;
      const [have, stop] = await Promise.all([
        admin.from('contacts').select('id').eq('user_id', s.user_id).eq('email', l.email).limit(1),
        admin.from('suppressions').select('value').eq('user_id', s.user_id).in('value', [l.email, domain]).limit(1),
      ]);
      if (have.error || stop.error) throw new Error((have.error ?? stop.error)!.message);
      if (have.data?.length || stop.data?.length) return false;
      const custom: Record<string, string> = { source: 'Find leads', country: l.country, products: String(l.products) };
      if (l.phone) custom['phone'] = l.phone;
      if (l.instagram) custom['instagram'] = l.instagram;
      const { data, error } = await admin.from('contacts').upsert([{ user_id: s.user_id, list_id: s.list_id, email: l.email, company: l.company, website: l.website, first_name: '', last_name: '', custom_fields: custom }], { onConflict: 'list_id,email', ignoreDuplicates: true }).select('id');
      if (error) throw new Error(error.message);
      return !!data?.length;
    };
    let filling: Promise<void> | null = null;
    const worker = async () => {
      while (Date.now() < stopAt && found + inFlight < s.target + 4 && found < s.target && blockedRow < 25) {
        if (!queue.length) {
          if (!order.length) return;
          await (filling ??= refill().finally(() => { filling = null; }));
          if (!queue.length && !order.length) return;
          continue;
        }
        const c = queue.shift()!;
        inFlight++;
        try {
          const r = await readStore(c, s);
          checked++;
          if (r === 'blocked') { blocked++; blockedRow++; continue; }
          blockedRow = 0;
          if (r && found < s.target) { found++; if (!(await save(r).catch(() => false))) found--; }
        } finally { inFlight--; }
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    Object.assign(patch, { found, checked, blocked, state: { crawl, order, queue } });
    if (found >= s.target) Object.assign(patch, { status: 'done', note: 'Your list is ready.' });
    else if (!queue.length && !order.length) Object.assign(patch, { status: 'done', note: found ? 'That is every matching store we could find this month.' : 'No matching store with an email was found. Try another niche or country.' });
    else if (blockedRow >= 25) {
      if (s.state.retry) Object.assign(patch, { status: 'stopped', note: 'Stores are refusing our server right now, so the search stopped. Try again later.' });
      else Object.assign(patch, { note: 'Stores are slowing us down. Trying again in a few minutes.', state: { crawl, order, queue, retry: true }, wait: true });
    } else patch['note'] = '';
  } catch (e) {
    patch['note'] = `Paused for a moment: ${e instanceof Error ? e.message.slice(0, 120) : 'something went wrong'}. Trying again.`;
    patch['wait'] = true;
  } finally {
    const wait = patch['wait'] ? 180_000 : 0;
    delete patch['wait'];
    const stamp = { ...patch, locked_until: new Date(Date.now() + wait).toISOString(), updated_at: new Date().toISOString() };
    // If the person pressed Stop meanwhile, keep it stopped.
    const { data: saved } = await admin.from('lead_searches').update(stamp).eq('id', id).eq('status', 'running').select('id');
    if (!saved?.length) await admin.from('lead_searches').update({ found: stamp['found' as never] ?? s.found, checked: stamp['checked' as never] ?? s.checked }).eq('id', id);
  }
}

/** Background job: carries on with searches whose page was closed. Gives up on any search older than 3 hours. */
export async function advanceOpenSearches(budgetMs: number) {
  const { data } = await admin.from('lead_searches').select('id,created_at').eq('status', 'running').lt('locked_until', new Date().toISOString()).order('updated_at').limit(1);
  const s = data?.[0] as { id: string; created_at: string } | undefined;
  if (!s) return 0;
  if (Date.now() - Date.parse(s.created_at) > 3 * 3_600_000) { await admin.from('lead_searches').update({ status: 'done', note: 'Stopped after 3 hours. The stores found so far are saved in your list.' }).eq('id', s.id); return 0; }
  await advanceSearch(s.id, budgetMs);
  return 1;
}

export const leadsAdmin = admin;
