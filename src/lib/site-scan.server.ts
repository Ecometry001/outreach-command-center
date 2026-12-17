import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '@/integrations/supabase/client.server';
import { analyzeStore, type ScanProduct } from './site-scan';

const admin = supabaseAdmin as unknown as SupabaseClient;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

async function get(url: string, ms = 7000): Promise<{ text: string; url: string } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: 'follow', headers: { 'user-agent': UA, accept: 'text/html,application/json' } });
    if (!res.ok) return null;
    return { text: (await res.text()).slice(0, 600_000), url: res.url || url };
  } catch { return null; } finally { clearTimeout(timer); }
}

type Contact = { id: string; user_id: string; list_id: string; company: string; website: string; email: string; custom_fields: Record<string, string> | null };

export async function scanContact(c: Contact) {
  const host = (c.website || c.email.split('@')[1] || '').replace(/^https?:\/\//i, '').replace(/\/.*$/, '').trim();
  const origin = `https://${host}`;
  const home = host ? await get(origin) : null;
  let products: ScanProduct[] | null = null;
  let productHtml: string | null = null;
  if (home) {
    const base = new URL(home.url).origin;
    const json = await get(`${base}/products.json?limit=60`, 6000);
    try { products = json ? ((JSON.parse(json.text) as { products?: ScanProduct[] }).products ?? null) : null; } catch { products = null; }
    const first = products?.find(p => p.handle);
    if (first) productHtml = (await get(`${base}/products/${first.handle}`, 6000))?.text ?? null;
  }
  const fields = c.custom_fields ?? {};
  const r = analyzeStore({ company: c.company || host.replace(/^www\./, '').split('.')[0] || '', homeHtml: home?.text ?? null, homeUrl: home?.url, products, productHtml, fields });
  const f = r.facts;
  return {
    ...r,
    custom: {
      ...fields,
      scan_at: new Date().toISOString(),
      scan_skip: r.skip,
      scan_line: r.line,
      scan_product: r.product,
      scan_item: r.item,
      scan_gaps: r.gaps.join(' | '),
      scan_facts: `${f.products} products · video ${f.video ? 'yes' : 'no'} · IG ${f.instagram ? 'yes' : 'no'} · TikTok ${f.tiktok ? 'yes' : 'no'} · FB ${f.facebook ? 'yes' : 'no'} · reviews ${f.reviews ? 'yes' : 'no'} · blog ${f.blog ? 'yes' : 'no'}`,
    },
  };
}

async function skipListFor(db: SupabaseClient, userId: string, listId: string) {
  const { data: list } = await db.from('contact_lists').select('name').eq('id', listId).single();
  const name = `${(list as { name: string } | null)?.name ?? 'List'} — skipped by scan`;
  const { data: found } = await db.from('contact_lists').select('id').eq('user_id', userId).eq('name', name).maybeSingle();
  if (found) return (found as { id: string }).id;
  const { data: made, error } = await db.from('contact_lists').insert({ user_id: userId, name }).select('id').single();
  if (error) throw new Error(error.message);
  return (made as { id: string }).id;
}

/** Scans unscanned active contacts. listId = one list (button); null = every list used by a campaign (background job). */
export async function scanSites(db: SupabaseClient, opts: { userId?: string; listId?: string | null; budgetMs: number; batch?: number }) {
  const started = Date.now();
  let listIds: string[] = [];
  if (opts.listId) listIds = [opts.listId];
  else {
    const { data } = await admin.from('campaign_lists').select('list_id, campaigns!inner(state)').in('campaigns.state', ['draft', 'active', 'paused']);
    listIds = [...new Set(((data ?? []) as { list_id: string }[]).map(r => r.list_id))];
  }
  if (!listIds.length) return { scanned: 0, skipped: 0, remaining: 0, log: [] as string[] };
  let scanned = 0, skipped = 0;
  const log: string[] = [];
  const skipLists = new Map<string, string>();
  while (Date.now() - started < opts.budgetMs) {
    let q = db.from('contacts').select('id,user_id,list_id,company,website,email,custom_fields').in('list_id', listIds).eq('status', 'active').is('custom_fields->>scan_at', null).limit(opts.batch ?? 12);
    if (opts.userId) q = q.eq('user_id', opts.userId);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as Contact[];
    if (!rows.length) break;
    await Promise.all(rows.map(async c => {
      try {
        const r = await scanContact(c);
        const patch: Record<string, unknown> = { custom_fields: r.custom };
        if (r.skip) {
          const key = c.user_id + c.list_id;
          if (!skipLists.has(key)) skipLists.set(key, await skipListFor(db, c.user_id, c.list_id));
          patch['list_id'] = skipLists.get(key);
          skipped++;
        }
        await db.from('contacts').update(patch).eq('id', c.id);
        scanned++;
      } catch (e) {
        await db.from('contacts').update({ custom_fields: { ...(c.custom_fields ?? {}), scan_at: new Date().toISOString(), scan_skip: '', scan_line: '', scan_error: e instanceof Error ? e.message.slice(0, 200) : 'scan failed' } }).eq('id', c.id);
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
