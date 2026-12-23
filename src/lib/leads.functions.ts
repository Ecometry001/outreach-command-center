import { createServerFn } from '@tanstack/react-start';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { z } from 'zod';
import { COUNTRIES, NICHES, ownWords } from './leads';

export type LeadSearch = { id: string; list_id: string | null; niche: string; country: string; target: number; status: 'running' | 'done' | 'stopped'; note: string; found: number; checked: number; blocked: number; created_at: string };
const COLUMNS = 'id,list_id,niche,country,target,status,note,found,checked,blocked,created_at';

export const listSearches = createServerFn({ method: 'GET' }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const { leadsAdmin } = await import('./leads.server');
  const { data, error } = await leadsAdmin.from('lead_searches').select(COLUMNS).eq('user_id', context.userId).order('created_at', { ascending: false }).limit(20);
  if (error) throw new Error('Could not load your searches. Please refresh the page.');
  return (data ?? []) as LeadSearch[];
});

export const startSearch = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth])
  .inputValidator(d => z.object({ niche: z.string().max(30), words: z.string().trim().max(200).default(''), country: z.string().max(2), target: z.number().int().min(10).max(200) }).parse(d))
  .handler(async ({ data, context }) => {
    const { leadsAdmin: db, MAX_PER_DAY } = await import('./leads.server');
    const country = COUNTRIES.find(c => c[0] === data.country);
    const preset = NICHES.find(n => n.id === data.niche);
    const own = data.niche === 'own' ? ownWords(data.words) : [];
    if (!country || (data.niche === 'own' ? !own.length : !preset)) throw new Error('Type at least one product, for example: dog collars');
    const { count, error } = await db.from('lead_searches').select('id', { count: 'exact', head: true }).eq('user_id', context.userId).gte('created_at', new Date(Date.now() - 86_400_000).toISOString());
    if (error) throw new Error('Could not start the search. Please try again.');
    if ((count ?? 0) >= MAX_PER_DAY) throw new Error(`You can run ${MAX_PER_DAY} searches in 24 hours. Please try again later.`);
    const { count: open } = await db.from('lead_searches').select('id', { count: 'exact', head: true }).eq('user_id', context.userId).eq('status', 'running');
    if (open) throw new Error('A search is already running. Wait for it to finish, or stop it first.');
    const niche = preset?.name ?? data.words;
    const day = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' });
    const list = await db.from('contact_lists').insert({ user_id: context.userId, name: `Found leads: ${niche}${country[0] ? `, ${country[1]}` : ''} (${day})`.slice(0, 160) }).select('id').single();
    if (list.error) throw new Error('Could not create the list. Please try again.');
    const listId = (list.data as { id: string }).id;
    const made = await db.from('lead_searches').insert({ user_id: context.userId, list_id: listId, niche, keywords: preset?.words ?? own, country: country[0], target: data.target }).select(COLUMNS).single();
    if (made.error) { await db.from('contact_lists').delete().eq('id', listId); throw new Error('A search is already running. Wait for it to finish, or stop it first.'); }
    return made.data as LeadSearch;
  });

const idOnly = (d: unknown) => z.object({ id: z.string().uuid() }).parse(d);

/** Moves the search forward for some seconds and returns where it is. The page calls it again until it is done. */
export const continueSearch = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(idOnly).handler(async ({ data, context }) => {
  const { leadsAdmin: db, advanceSearch } = await import('./leads.server');
  const mine = () => db.from('lead_searches').select(COLUMNS).eq('id', data.id).eq('user_id', context.userId).single();
  if ((await mine()).error) throw new Error('Search not found.');
  await advanceSearch(data.id, 14_000);
  const { data: row, error } = await mine();
  if (error) throw new Error('Search not found.');
  return row as LeadSearch;
});

export const stopSearch = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(idOnly).handler(async ({ data, context }) => {
  const { leadsAdmin: db } = await import('./leads.server');
  const { error } = await db.from('lead_searches').update({ status: 'stopped', note: 'You stopped this search. The stores found so far are saved in your list.' }).eq('id', data.id).eq('user_id', context.userId).eq('status', 'running');
  if (error) throw new Error('Could not stop the search. Please try again.');
});
