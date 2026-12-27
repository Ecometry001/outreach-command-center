// Server-only: the heavy counters (dashboard totals, analytics, mailbox counts) are computed in the
// background every few minutes and saved in stats_cache, so pages read them instantly instead of
// counting hundreds of thousands of rows on every visit.
import type { SupabaseClient } from '@supabase/supabase-js';

const FRESH_MS = 15 * 60000; // pages use a saved value up to this old (the background keeps it ~3 min fresh)
let lastRefresh = 0;

type Row = { value: unknown; updated_at: string };

export async function readCache<T>(db: SupabaseClient, userId: string, name: string, maxAgeMs = FRESH_MS): Promise<T | null> {
  const { data, error } = await db.from('stats_cache').select('value,updated_at').eq('user_id', userId).eq('name', name).maybeSingle();
  if (error || !data) return null;
  const row = data as Row;
  return Date.now() - new Date(row.updated_at).getTime() <= maxAgeMs ? (row.value as T) : null;
}

export async function writeCache(db: SupabaseClient, userId: string, name: string, value: unknown) {
  await db.from('stats_cache').upsert({ user_id: userId, name, value, updated_at: new Date().toISOString() }, { onConflict: 'user_id,name' });
}

/** Saved value when fresh, otherwise computed now (and saved for the next visit). */
export async function cached<T>(db: SupabaseClient, userId: string, name: string, load: () => Promise<T>): Promise<T> {
  const hit = await readCache<T>(db, userId, name).catch(() => null);
  if (hit != null) return hit;
  const value = await load();
  if (value != null) await writeCache(db, userId, name, value).catch(() => null);
  return value;
}

export async function mailKindCounts(db: SupabaseClient, userId: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const base = (): any => db.from('mailbox_thread_index').select('thread_key', { count: 'exact', head: true }).eq('user_id', userId);
  const n = async (q: PromiseLike<{ count: number | null }>) => (await q).count ?? 0;
  const [replies, bounces, delays, auto] = await Promise.all([
    n(base().eq('has_reply', true)),
    n(base().eq('has_bounce', true)),
    n(base().eq('has_delay', true).eq('has_bounce', false)),
    n(base().eq('has_auto', true).eq('has_reply', false)),
  ]);
  return { replies, bounces, delays, auto };
}

/** Recomputes every owner's counters. Called by the background engine; runs at most every 3 minutes. */
export async function refreshStats(db: SupabaseClient, budgetMs = 25000) {
  if (Date.now() - lastRefresh < 3 * 60000) return [];
  lastRefresh = Date.now();
  const end = Date.now() + budgetMs;
  const { data } = await db.from('inboxes').select('user_id');
  const owners = [...new Set(((data ?? []) as { user_id: string }[]).map(r => r.user_id))];
  const log: string[] = [];
  for (const userId of owners) {
    if (Date.now() > end) break;
    const [counts, totals, kinds] = await Promise.all([
      db.rpc('workspace_counts_live', { p_user: userId }),
      db.rpc('message_totals_live', { p_user: userId }),
      mailKindCounts(db, userId).catch(() => null),
    ]);
    if (!counts.error && counts.data) await writeCache(db, userId, 'workspace_counts', counts.data).catch(() => null);
    if (!totals.error && totals.data) await writeCache(db, userId, 'message_totals', totals.data).catch(() => null);
    if (kinds) await writeCache(db, userId, 'mail_kinds', kinds).catch(() => null);
    log.push('stats refreshed');
  }
  return log;
}
