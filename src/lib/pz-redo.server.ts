// Re-checks the personal notes that are still waiting to be sent, with the corrected writer, so no old text goes out when a campaign is resumed.
// Never touches an email that was already sent.
import type { SupabaseClient } from '@supabase/supabase-js';

type C = { id: string; email: string; company: string; website: string; custom_fields: Record<string, string> | null };

export async function pzRedo(db: SupabaseClient, p: Record<string, unknown>) {
  const { writeOne, PZ_CAMPAIGN } = await import('./personal-email.server');
  const stop = Date.now() + Math.min(55000, Number(p['ms'] ?? 50000));
  const conc = Math.min(10, Math.max(1, Number(p['concurrency'] ?? 6)));
  let after = String(p['after'] ?? ''); let checked = 0, rewritten = 0, held = 0, stopped = 0, done = false;
  const now = () => new Date().toISOString();
  while (Date.now() < stop - 20000) {
    let q = db.from('enrollments').select('id,contact_id').eq('campaign_id', PZ_CAMPAIGN).eq('status', 'pending').eq('step_position', 0).order('id').limit(conc * 3);
    if (after) q = q.gt('id', after);
    const { data: en } = await q;
    const list = (en ?? []) as { id: string; contact_id: string }[];
    if (!list.length) { done = true; break; }
    after = list.at(-1)!.id;
    const { data: cs } = await db.from('contacts').select('id,email,company,website,custom_fields').in('id', list.map(e => e.contact_id));
    const byId = new Map(((cs ?? []) as unknown as C[]).map(c => [c.id, c]));
    const todo = list.map(e => ({ e, c: byId.get(e.contact_id) })).filter((x): x is { e: { id: string; contact_id: string }; c: C } => !!x.c && x.c.custom_fields?.['pz_v'] !== '2');
    for (let i = 0; i < todo.length; i += conc) {
      await Promise.all(todo.slice(i, i + conc).map(async ({ e, c }) => {
        checked++;
        const r = await writeOne(c).catch((err: unknown) => ({ ok: false as const, reason: err instanceof Error ? err.message.slice(0, 100) : 'error' })) as { ok: boolean; reason?: string; subject?: string; body?: string; first_name?: string };
        const cf: Record<string, string> = { ...(c.custom_fields ?? {}) };
        if (r.ok && r.subject && r.body) {
          Object.assign(cf, { pz_at: now(), pz_ok: '1', pz_subject: r.subject, pz_body: r.body, pz_name: r.first_name ?? '', pz_note: '', pz_v: '2' });
          await db.from('contacts').update({ custom_fields: cf }).eq('id', c.id); rewritten++;
        } else if (/busy/i.test(r.reason ?? '')) { // needs the AI (another language): written later by the normal job, then enrolled again
          delete cf['pz_at']; Object.assign(cf, { pz_ok: '', pz_subject: '', pz_body: '', pz_name: '', pz_note: 'waiting for the AI', pz_v: '' });
          await db.from('contacts').update({ custom_fields: cf }).eq('id', c.id);
          await db.from('enrollments').delete().eq('id', e.id).eq('status', 'pending'); held++;
        } else {
          Object.assign(cf, { pz_at: now(), pz_ok: '0', pz_subject: '', pz_body: '', pz_name: '', pz_note: r.reason ?? 'no draft', pz_v: '2' });
          await db.from('contacts').update({ custom_fields: cf }).eq('id', c.id);
          await db.from('enrollments').update({ status: 'stopped', error_message: `Not sent: note could not be verified (${(r.reason ?? 'no draft').slice(0, 60)})` }).eq('id', e.id).eq('status', 'pending'); stopped++;
        }
      }));
    }
  }
  return { checked, rewritten, held, stopped, after, done };
}
