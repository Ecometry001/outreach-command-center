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

export const getScraperKey = createServerFn({ method: 'GET' }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const { data } = await untyped(context.supabase).from('app_settings').select('scraper_api_key').eq('user_id', context.userId).maybeSingle();
  return { key: (data as { scraper_api_key?: string } | null)?.scraper_api_key ?? '' };
});

/** Saves the ScraperAPI key and checks it works (shows the credits left). */
export const saveScraperKey = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ key: z.string().trim().max(200) }).parse(d)).handler(async ({ data, context }) => {
  const db = untyped(context.supabase); await owner(db);
  const { error } = await db.from('app_settings').upsert({ user_id: context.userId, scraper_api_key: data.key, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
  if (!data.key) return { left: null as number | null };
  const res = await fetch(`https://api.scraperapi.com/account?api_key=${encodeURIComponent(data.key)}`, { signal: AbortSignal.timeout(15000) }).catch(() => null);
  const json = res?.ok ? await res.json().catch(() => null) as { requestCount?: number; requestLimit?: number } | null : null;
  if (!json || typeof json.requestLimit !== 'number') throw new Error('Saved, but ScraperAPI did not accept this key. Copy it again from dashboard.scraperapi.com.');
  return { left: json.requestLimit - (json.requestCount ?? 0) };
});
