import { createServerFn } from '@tanstack/react-start';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { z } from 'zod';

const untyped = (db: unknown) => db as SupabaseClient;
const owner = async (db: SupabaseClient) => { const r = await db.rpc('is_workspace_owner'); if (r.data !== true) throw new Error('Only the workspace owner can do this.'); };

/** Finds every email, phone, WhatsApp and social link a store publishes. */
export const extractFromSite = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ url: z.string().min(3).max(300), mode: z.enum(['single', 'quick', 'deep']).default('quick'), focus: z.enum(['all', 'contact']).default('all'), extra: z.array(z.string().max(120)).max(20).default([]), checkout: z.boolean().default(false) }).parse(d)).handler(async ({ data, context }) => {
  await owner(untyped(context.supabase));
  const { extractSite } = await import('./extractor.server');
  return extractSite(data.url, { mode: data.mode, focus: data.focus, extra: data.extra, checkout: data.checkout });
});

/** Finds the websites connected to an email address. */
export const extractFromEmail = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ email: z.string().email().max(200) }).parse(d)).handler(async ({ data, context }) => {
  const db = untyped(context.supabase); await owner(db);
  const { data: rows } = await db.from('contacts').select('website,company').ilike('email', data.email.trim()).limit(10);
  const { findSitesForEmail } = await import('./extractor.server');
  return findSitesForEmail(data.email, (rows ?? []) as { website: string; company: string }[]);
});
