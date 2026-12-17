import { createServerFn } from '@tanstack/react-start';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { z } from 'zod';

const untyped = (db: unknown) => db as SupabaseClient;
const owner = async (db: SupabaseClient) => { const r = await db.rpc('is_workspace_owner'); if (r.data !== true) throw new Error('Only the workspace owner can do this.'); };

/** Scans a batch of the list's store websites; call repeatedly until remaining is 0. */
export const scanWebsites = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ list_id: z.string().uuid() }).parse(d)).handler(async ({ data, context }) => {
  const db = untyped(context.supabase); await owner(db);
  const { scanSites } = await import('./site-scan.server');
  return scanSites(db, { userId: context.userId, listId: data.list_id, budgetMs: 25000, batch: 10 });
});

/** How far the scan has got for one list. */
export const scanStats = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ list_id: z.string().uuid() }).parse(d)).handler(async ({ data, context }) => {
  const db = untyped(context.supabase);
  const count = async (q: PromiseLike<{ count: number | null }>) => (await q).count ?? 0;
  const base = () => db.from('contacts').select('id', { count: 'exact', head: true }).eq('list_id', data.list_id).eq('status', 'active');
  const { data: list } = await db.from('contact_lists').select('name').eq('id', data.list_id).single();
  const { data: skipList } = await db.from('contact_lists').select('id').eq('name', `${(list as { name: string } | null)?.name ?? ''} — skipped by scan`).maybeSingle();
  const [total, pending, ready, skipped] = await Promise.all([
    count(base()),
    count(base().is('custom_fields->>scan_at', null)),
    count(base().not('custom_fields->>scan_line', 'is', null).neq('custom_fields->>scan_line', '')),
    skipList ? count(db.from('contacts').select('id', { count: 'exact', head: true }).eq('list_id', (skipList as { id: string }).id)) : Promise.resolve(0),
  ]);
  return { total, pending, ready, skipped };
});
