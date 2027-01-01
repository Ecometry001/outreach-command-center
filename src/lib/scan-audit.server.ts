// Read-only audit: compares what our emails said about a store (product / items / personal note) with what the store's own product list says now.
import type { SupabaseClient } from '@supabase/supabase-js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
type C = { id: string; email: string; company: string; website: string; custom_fields: Record<string, string> | null };
type Prod = { title: string; handle?: string; product_type?: string; created_at?: string };

export async function scanAudit(db: SupabaseClient, p: Record<string, unknown>) {
  const n = Math.min(30, Number(p['n'] ?? 24)); const offset = Number(p['offset'] ?? 0); const kind = String(p['kind'] ?? 'scan');
  const base = db.from('contacts').select('id,email,company,website,custom_fields');
  const filtered = kind === 'pz' ? base.eq('custom_fields->>pz_ok', '1') : base.not('custom_fields->>scan_product', 'is', null).neq('custom_fields->>scan_product', '');
  const { data, error } = await filtered.order('id').range(offset, offset + n - 1);
  if (error) return { error: error.message };
  const rows = await Promise.all(((data ?? []) as unknown as C[]).map(async c => {
    const f = c.custom_fields ?? {};
    const host = (c.website || '').replace(/^https?:\/\//i, '').replace(/\/.*$/, '').trim();
    let status = 0, count = -1, titles: string[] = [], created: string[] = [], types: [string, number][] = [], idx = -2, newProd = '', newItem = '';
    if (host) {
      try {
        const r = await fetch(`https://${host}/products.json?limit=250`, { redirect: 'follow', signal: AbortSignal.timeout(8000), headers: { 'user-agent': UA, accept: 'application/json' } });
        status = r.status;
        if (r.ok) {
          const ps = (((await r.json()) as { products?: Prod[] }).products ?? []);
          count = ps.length; titles = ps.slice(0, 6).map(x => x.title.slice(0, 70));
          created = [ps[0]?.created_at?.slice(0, 10) ?? '', ps.at(-1)?.created_at?.slice(0, 10) ?? ''];
          const tally: Record<string, number> = {};
          for (const x of ps) { const t = (x.product_type || '(none)').toLowerCase(); tally[t] = (tally[t] ?? 0) + 1; }
          types = Object.entries(tally).sort((a, b) => b[1] - a[1]).slice(0, 3);
          const stored = (f['scan_product'] ?? '').toLowerCase().split(/\s+/).filter(w => w.length > 2);
          if (stored.length) idx = ps.findIndex(x => stored.every(w => x.title.toLowerCase().includes(w)));
          // what the corrected logic says, on the same first 60 products the scan reads
          const { itemNoun, representativeTitles, storeName } = await import('./site-scan');
          const sample = ps.slice(0, 60).map(x => ({ title: x.title, handle: x.handle ?? '', ...(x.product_type ? { product_type: x.product_type } : {}) }));
          const home = await fetch(`https://${host}/`, { redirect: 'follow', signal: AbortSignal.timeout(6000), headers: { 'user-agent': UA } }).then(h => (h.ok ? h.text() : '')).catch(() => '');
          newItem = itemNoun(sample); newProd = representativeTitles(sample, storeName(c.company, host), home.slice(0, 400_000), 1)[0] ?? '';
        }
      } catch { status = -1; }
    }
    const common = { d: host, st: status, n: count, types, t6: titles, created, niche: (f['sr_niche'] || f['sr_industry'] || '').slice(0, 60) };
    if (kind === 'pz') return { ...common, subj: f['pz_subject'] ?? '', body: (f['pz_body'] ?? '').slice(0, 450), lead_products: (f['sr_products'] ?? '').slice(0, 120) };
    return { ...common, prod: f['scan_product'] ?? '', item: f['scan_item'] ?? '', new_prod: newProd, new_item: newItem, idx, cats: (f['maincategories'] ?? '').slice(0, 80), gen: f['scan_generic'] ?? '' };
  }));
  return { kind, offset, rows };
}
