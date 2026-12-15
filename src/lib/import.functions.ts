import { createServerFn } from '@tanstack/react-start';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { z } from 'zod';

const untyped = (db: unknown) => db as SupabaseClient;
const text = (max: number) => z.unknown().transform(v => (typeof v === 'string' ? v.trim().slice(0, max) : ''));
const rowSchema = z.object({
  email: text(320), first_name: text(300), last_name: text(300), company: text(300), website: text(2000),
  custom_fields: z.unknown().transform(v => {
    const out: Record<string, string> = {};
    if (v && typeof v === 'object') for (const [k, val] of Object.entries(v as Record<string, unknown>).slice(0, 40)) if (typeof val === 'string' && val.trim()) out[k.slice(0, 60)] = val.slice(0, 2000);
    return out;
  }),
});
const strictEmail = z.email();

/** Imports up to 1,000 contacts. Bad rows are skipped one by one, never the whole batch. */
export const importContacts = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth])
  .inputValidator(d => z.object({ list_id: z.string().uuid(), contacts: z.array(rowSchema).min(1).max(1000) }).parse(d))
  .handler(async ({ data, context }) => {
    const db = untyped(context.supabase);
    const list = await db.from('contact_lists').select('id').eq('id', data.list_id).single();
    if (list.error) throw new Error('List not found.');
    // Each account can hold up to 200,000 contacts so the shared database stays fast for everyone.
    const { count: existing } = await db.from('contacts').select('id', { count: 'exact', head: true }).eq('user_id', context.userId);
    const room = 200000 - (existing ?? 0);
    if (room <= 0) throw new Error('Your account has reached 200,000 contacts. Delete old lists to make room.');
    if (data.contacts.length > room) data.contacts = data.contacts.slice(0, room);
    const good = new Map<string, (typeof data.contacts)[number]>();
    let invalid = 0;
    for (const c of data.contacts) {
      const email = c.email.toLowerCase();
      if (!strictEmail.safeParse(email).success) { invalid++; continue; }
      if (!good.has(email)) good.set(email, { ...c, email });
    }
    if (!good.size) return { added: 0, duplicates: data.contacts.length - invalid, invalid };
    const rows = [...good.values()].map(c => ({ ...c, list_id: data.list_id, user_id: context.userId }));
    const result = await db.from('contacts').upsert(rows, { onConflict: 'list_id,email', ignoreDuplicates: true }).select('id');
    if (result.error) throw new Error(result.error.message);
    const added = result.data?.length ?? 0;
    return { added, duplicates: data.contacts.length - invalid - added, invalid };
  });

export type ListContact = { id: string; email: string; first_name: string; last_name: string; company: string; website: string; status: string; email_check: string | null; custom_fields: Record<string, string> | null };

/** One page (100) of a list's contacts, with the total, so big lists are fully browsable. */
export const listContacts = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth])
  .inputValidator(d => z.object({ list_id: z.string().uuid(), search: z.string().trim().max(100), status: z.string().max(20), offset: z.number().int().min(0).max(1000000) }).parse(d))
  .handler(async ({ data, context }) => {
    const db = untyped(context.supabase);
    let q = db.from('contacts').select('id,email,first_name,last_name,company,website,status,email_check,custom_fields', { count: 'exact' }).eq('list_id', data.list_id);
    const term = data.search.replace(/[^\p{L}\p{N}@._\- ]/gu, '').trim();
    if (term) q = q.or(`email.ilike.%${term}%,company.ilike.%${term}%,first_name.ilike.%${term}%,website.ilike.%${term}%`);
    if (data.status) q = q.eq('status', data.status);
    const { data: rows, count, error } = await q.order('created_at', { ascending: true }).range(data.offset, data.offset + 99);
    if (error) throw new Error(error.message);
    return { rows: (rows ?? []) as ListContact[], total: count ?? 0 };
  });
