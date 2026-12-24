// Extra tasks for the owner's ops endpoint (auth is checked in the route before this runs).
import type { SupabaseClient } from '@supabase/supabase-js';

type P = Record<string, unknown>;
export async function extraTask(task: string, p: P, db: SupabaseClient): Promise<Response | null> {
  if (task === 'pzwrite') {
    const { writePersonal } = await import('./personal-email.server');
    return Response.json(await writePersonal(db, Math.min(58000, Number(p['ms'] ?? 55000)), Number(p['concurrency'] ?? 6), Number(p['offset'] ?? 0)));
  }
  if (task === 'pzone') {
    const { writeOne } = await import('./personal-email.server');
    try { return Response.json(await writeOne({ id: '', email: String(p['email'] ?? ''), company: String(p['company'] ?? ''), website: String(p['website'] ?? ''), custom_fields: (p['fields'] as Record<string, string>) ?? {} })); }
    catch (e) { return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 }); }
  }
  return null;
}
