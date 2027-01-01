import { createServerFn } from '@tanstack/react-start';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { z } from 'zod';

// A finished campaign can hold tens of thousands of sent emails and enrollments. Deleting it in a single
// statement runs past the database time limit and fails, so it is cleared in short slices instead.
// The page keeps calling this until it answers done. Sent history stays (it is only detached from the campaign).
const SLICE = 150;
const BUDGET_MS = 15000;

export const deleteCampaign = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    const admin = supabaseAdmin as unknown as import('@supabase/supabase-js').SupabaseClient;

    // Ownership check through the signed-in user's own access rules.
    const { data: campaign, error: lookupError } = await context.supabase.from('campaigns').select('id,state').eq('id', data.id).maybeSingle();
    if (lookupError) throw new Error(lookupError.message);
    if (!campaign) throw new Error('Campaign not found.');
    if (campaign.state === 'active') throw new Error('Pause this campaign before deleting it.');

    const started = Date.now();
    let processed = 0;

    // Returns true when nothing is left for this table, false when the time budget ran out first.
    const clear = async (table: 'sent_emails' | 'replies' | 'enrollments') => {
      while (Date.now() - started < BUDGET_MS) {
        const { data: rows, error } = await admin.from(table).select('id').eq('campaign_id', data.id).limit(SLICE);
        if (error) throw new Error(error.message);
        const ids = (rows ?? []).map((r: { id: string }) => r.id);
        if (!ids.length) return true;
        const result =
          table === 'enrollments' ? await admin.from(table).delete().in('id', ids)
          : table === 'sent_emails' ? await admin.from(table).update({ campaign_id: null, enrollment_id: null }).in('id', ids)
          : await admin.from(table).update({ campaign_id: null }).in('id', ids);
        if (result.error) throw new Error(result.error.message);
        processed += ids.length;
      }
      return false;
    };

    for (const table of ['sent_emails', 'replies', 'enrollments'] as const) {
      if (!(await clear(table))) return { done: false, processed };
    }

    const { error } = await context.supabase.from('campaigns').delete().eq('id', data.id);
    if (error) throw new Error(error.message);
    return { done: true, processed };
  });
