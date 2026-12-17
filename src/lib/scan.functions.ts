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
