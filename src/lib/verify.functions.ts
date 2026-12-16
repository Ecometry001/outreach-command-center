import { createServerFn } from '@tanstack/react-start';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { z } from 'zod';

const untyped = (db: unknown) => db as SupabaseClient;

/** One round of deep verification on a list; the page calls it again until `remaining` is 0. */
export const deepVerifyList = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth])
  .inputValidator(d => z.object({ list_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { deepVerify } = await import('./verify.server');
    return deepVerify(untyped(context.supabase), context.userId, data.list_id);
  });

export const getVerifierKey = createServerFn({ method: 'GET' }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const { data } = await untyped(context.supabase).from('app_settings').select('verifier_api_key').eq('user_id', context.userId).maybeSingle();
  return { key: (data as { verifier_api_key?: string } | null)?.verifier_api_key ?? '' };
});

export const saveVerifierKey = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth])
  .inputValidator(d => z.object({ key: z.string().trim().max(200) }).parse(d))
  .handler(async ({ data, context }) => {
    const db = untyped(context.supabase);
    const { error } = await db.from('app_settings').upsert({ user_id: context.userId, verifier_api_key: data.key, updated_at: new Date().toISOString() });
    if (error) throw new Error(error.message);
    if (!data.key) return { ok: true, credits: null as number | null };
    // Check the key works and show the remaining credits.
    const res = await fetch(`https://api.millionverifier.com/api/v3/credits?api=${encodeURIComponent(data.key)}`, { signal: AbortSignal.timeout(10000) }).catch(() => null);
    const json = res?.ok ? await res.json().catch(() => null) as { credits?: number; error?: string } | null : null;
    if (!json || json.error || typeof json.credits !== 'number') throw new Error(`Saved, but MillionVerifier did not accept this key${json?.error ? ` (${json.error})` : ''}. Check you copied it from app.millionverifier.com/api.`);
    return { ok: true, credits: json.credits };
  });
