// Re-reads the stores that still have an email waiting, with the corrected scan, so follow-ups never repeat an old wrong product or item.
// When a store cannot be verified (site blocked, down or locked) the stored claims are replaced by the neutral "products" and no product name.
import type { SupabaseClient } from '@supabase/supabase-js';
import { genericLine } from './site-scan';

type C = { id: string; user_id: string; list_id: string; company: string; website: string; email: string; custom_fields: Record<string, string> | null };

export async function scanRedo(db: SupabaseClient, p: Record<string, unknown>) {
  const { scanContact } = await import('./site-scan.server');
  const stop = Date.now() + Math.min(55000, Number(p['ms'] ?? 50000));
  const conc = Math.min(12, Math.max(1, Number(p['concurrency'] ?? 8)));
  const { data: st } = await db.from('campaign_steps').select('campaign_id').or('body.ilike.%scan_item%,body.ilike.%scan_product%,body.ilike.%scan_line%,subject.ilike.%scan_item%,subject.ilike.%scan_product%');
  const camps = [...new Set(((st ?? []) as { campaign_id: string }[]).map(r => r.campaign_id))];
  let after = String(p['after'] ?? ''); let checked = 0, rescanned = 0, neutral = 0, done = false;
  while (camps.length && Date.now() < stop - 20000) {
    let q = db.from('enrollments').select('id,contact_id').in('campaign_id', camps).eq('status', 'pending').order('id').limit(conc * 3);
    if (after) q = q.gt('id', after);
    const { data: en } = await q;
    const list = (en ?? []) as { id: string; contact_id: string }[];
    if (!list.length) { done = true; break; }
    after = list.at(-1)!.id;
    const { data: cs } = await db.from('contacts').select('id,user_id,list_id,company,website,email,custom_fields').in('id', [...new Set(list.map(e => e.contact_id))]);
    const todo = ((cs ?? []) as unknown as C[]).filter(c => c.custom_fields?.['scan_v'] !== '2');
    for (let i = 0; i < todo.length; i += conc) {
      await Promise.all(todo.slice(i, i + conc).map(async c => {
        checked++;
        const r = await scanContact(c).catch(() => null);
        const cf: Record<string, string> = { ...(c.custom_fields ?? {}) };
        if (r && !('blocked' in r) && !r.skip) { Object.assign(cf, r.custom, { scan_v: '2' }); rescanned++; }
        // a real finding (site down, locked, no products) is final; a block or error is neutral for now and tried again on the next pass ('2b')
        else {
          // the old first-email text is replaced too, so a first email never repeats a claim we could not re-check
          const host = (c.website ?? '').replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, ''); const ads = /ad library/i.test(cf['source'] ?? '');
          Object.assign(cf, { scan_item: 'products', scan_product: '', scan_line: genericLine(c.company ?? '', host, ads), scan_variant: ads ? 'A' : 'B', scan_v: r && !('blocked' in r) ? '2' : '2b' }); neutral++;
        }
        await db.from('contacts').update({ custom_fields: cf }).eq('id', c.id);
      }));
    }
  }
  return { checked, rescanned, neutral, after, done };
}
