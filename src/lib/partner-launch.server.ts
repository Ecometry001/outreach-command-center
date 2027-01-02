// Builds and starts the partnership campaign from contacts already loaded into the owner's lists.
// Called only from the owner's ops endpoint (auth is checked in the route). Modes:
//   plan   - changes nothing; shows who would be written to, from which inboxes, and a rendered sample email
//   build  - creates the campaign PAUSED with its email, inboxes and contacts (safe to run again)
//   launch - starts it
//   status - progress counts
import type { SupabaseClient } from '@supabase/supabase-js';
import { personalize, spamCheck } from './outreach-rules';

type P = Record<string, unknown>;
const OWNER = '7b6d5e4e-3c90-48e1-815b-37225ec1ca4e';
const NAME = 'Partnership 2027 - Shopify + WooCommerce';
const SUBJECT = 'Partnering with {{brand}}';
// No website, no address, no price, no sign-off (each inbox adds its own signature).
const BODY_A = `Hi {{brand}} team,

It looks like {{brand}} launched recently. Most new stores I speak to are stuck in the same place: money goes into ads and posting, people visit, but the orders don't follow, and every week of waiting costs more.

I work with Ecomertry Digital, and instead of selling you a service I'd like to partner with {{brand}}: we handle the marketing and content, you pay nothing upfront, and we only earn when it brings you real orders. No sales, no payments.

Reply with your WhatsApp number and I'll message you a plan made for {{brand}}.`;
const BODY_B = `Hi {{brand}} team,

It looks like {{brand}} launched recently. Most new stores I speak to are stuck in the same place: money goes into ads and posting, people visit, but the orders don't follow, and every week of waiting costs more.

I work with Ecomertry Digital, and instead of selling you a service I'd like to partner with {{brand}}: we handle the marketing and content, you pay nothing upfront, and we only earn when it brings you real orders. No sales, no payments.

Worth a look? Reply "yes" and I'll send over a plan made for {{brand}}.`;

type Contact = { id: string; email: string; list_id: string; created_at: string; custom_fields: Record<string, string> | null; fixed?: boolean };
type Inbox = { id: string; email: string; active: boolean; status: string; limit_paused_until: string | null; sender_name: string | null; signature: string | null };

// "Hi {{brand}} team" has to read like a real store name: drop page titles, gibberish domains, emoji and stray symbols.
const GENERIC = /^(home|homepage|home page|welcome|shop|store|online store|my store|my shop|default|coming soon|just another.*|untitled|index|main|website|site|products?|catalog|collections?|login|account|cart|checkout|under construction|dropship.*|demo.*|test.*|shopify|woocommerce|wordpress.*|sample.*|new store|your store|my site|blog|about( us)?|contact( us)?|shop now|storefront|ma boutique.*)$/i;
function cleanBrand(raw: string): string | null {
  let b = raw.replace(/[\u00ad\u200b-\u200f\u2060\ufeff\ufe0f]/g, '').replace(/[\u2122\u00ae\u00a9]/g, '').replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]/gu, '').replace(/\s+/g, ' ').trim();
  b = b.split(/\s[\u00b7|]\s/)[0]!.replace(/[\s\u00b7|:\-\u2013\u2014.,]+$/g, '').trim();
  if (b.length < 3 || b.length > 40 || GENERIC.test(b) || !/[a-z]{2}/i.test(b)) return null;
  if (/^[A-Za-z]+$/.test(b) && b.length >= 7 && ((b.match(/[aeiouy]/gi) ?? []).length / b.length < 0.25 || /[b-df-hj-np-tv-xz]{5,}/i.test(b))) return null; // letter soup from a random domain
  if (/^[a-z][a-z0-9]*$/.test(b)) b = b.charAt(0).toUpperCase() + b.slice(1);
  return b;
}
// Obvious French names wait for their own French wave (they are not dropped).
const FRENCH = /[\u00e0\u00e2\u00e7\u00e9\u00e8\u00ea\u00eb\u00ee\u00ef\u00f4\u00f9\u00fb\u00fc\u0153]|(^|[\s'\u2019-])(la|le|les|du|des|chez|pour|mon|ma|mes|et|aux|notre|votre)($|[\s'\u2019-])/i;

const chunks = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const shuffle = <T,>(a: T[]) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j]!, b[i]!]; } return b; };

async function knownEmails(db: SupabaseClient, emails: string[]) {
  const known = new Set<string>();
  for (const chunk of chunks(emails, 200)) {
    const [s, m] = await Promise.all([
      db.from('suppressions').select('value').eq('user_id', OWNER).in('value', chunk),
      db.from('sent_emails').select('recipient').eq('user_id', OWNER).in('recipient', chunk),
    ]);
    for (const r of (s.data ?? []) as { value: string }[]) known.add(r.value.toLowerCase());
    for (const r of (m.data ?? []) as { recipient: string }[]) known.add(r.recipient.toLowerCase());
  }
  return known;
}

async function pickContacts(db: SupabaseClient, listName: string, cap: number, taken: Set<string>, own: Set<string>) {
  const { data: list } = await db.from('contact_lists').select('id').eq('user_id', OWNER).eq('name', listName).maybeSingle();
  if (!list) return { listName, found: 0, picked: [] as Contact[], skipped: {} as Record<string, number> };
  const all: Contact[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await db.from('contacts').select('id,email,list_id,created_at,custom_fields').eq('user_id', OWNER).eq('list_id', (list as { id: string }).id).eq('status', 'active').order('created_at', { ascending: false }).order('id').range(from, from + 999);
    const rows = (data ?? []) as Contact[];
    all.push(...rows);
    if (rows.length < 1000) break;
  }
  const skipped: Record<string, number> = { bad_brand: 0, french_deferred: 0, own_inbox: 0, duplicate: 0, suppressed_or_emailed: 0 };
  const candidates: Contact[] = [];
  const seen = new Set<string>();
  for (const c of all) {
    const e = c.email.trim().toLowerCase();
    const raw = String(c.custom_fields?.['brand'] ?? '');
    const brand = cleanBrand(raw);
    if (!brand) { skipped['bad_brand']!++; continue; }
    if (FRENCH.test(brand)) { skipped['french_deferred']!++; continue; }
    if (own.has(e)) { skipped['own_inbox']!++; continue; }
    if (taken.has(e) || seen.has(e)) { skipped['duplicate']!++; continue; }
    seen.add(e); candidates.push({ ...c, email: e, custom_fields: { ...(c.custom_fields ?? {}), brand }, fixed: brand !== raw });
  }
  const known = await knownEmails(db, candidates.map(c => c.email));
  const picked: Contact[] = [];
  for (const c of candidates) {
    if (known.has(c.email)) { skipped['suppressed_or_emailed']!++; continue; }
    if (picked.length < cap) { picked.push(c); taken.add(c.email); }
  }
  return { listName, found: all.length, picked, skipped };
}

async function pickInboxes(db: SupabaseClient, exclude: string[]) {
  const { data } = await db.from('inboxes').select('id,email,active,status,limit_paused_until,sender_name,signature').eq('user_id', OWNER).eq('status', 'connected');
  const ex = new Set(exclude.map(e => e.toLowerCase()));
  // Active inboxes, and inboxes that Gmail paused for a day (they turn back on by themselves). Switched-off inboxes stay out.
  return ((data ?? []) as Inbox[]).filter(i => !ex.has(i.email.toLowerCase()) && (i.active || i.limit_paused_until)).sort((a, b) => a.email.localeCompare(b.email));
}

export async function partnerLaunch(db: SupabaseClient, p: P): Promise<Response> {
  const mode = String(p['mode'] ?? 'plan');
  const cap = Math.min(1500, Math.max(1, Number(p['per_list'] ?? 1000)));
  const lists = (p['lists'] as string[] | undefined) ?? ['Partner 2027 - Shopify', 'Partner 2027 - WooCommerce'];
  const exclude = (p['exclude'] as string[] | undefined) ?? [];
  const interval = Math.max(144, Number(p['interval_seconds'] ?? 300));
  const timezone = String(p['timezone'] ?? 'America/New_York');
  const startHour = Number(p['start_hour'] ?? 7);
  const endHour = Number(p['end_hour'] ?? 23);

  const { data: existing } = await db.from('campaigns').select('id,state').eq('user_id', OWNER).eq('name', NAME).maybeSingle();
  const camp = existing as { id: string; state: string } | null;

  if (mode === 'status') {
    if (!camp) return Response.json({ campaign: null });
    const count = async (q: PromiseLike<{ count: number | null }>) => (await q).count ?? 0;
    const hourAgo = new Date(Date.now() - 3600_000).toISOString();
    const [pending, completed, error, sending, stopped, sent, sentHour, v0, v1] = await Promise.all([
      ...['pending', 'completed', 'error', 'sending', 'stopped'].map(s => count(db.from('enrollments').select('id', { count: 'exact', head: true }).eq('campaign_id', camp.id).eq('status', s))),
      count(db.from('sent_emails').select('id', { count: 'exact', head: true }).eq('campaign_id', camp.id)),
      count(db.from('sent_emails').select('id', { count: 'exact', head: true }).eq('campaign_id', camp.id).gte('sent_at', hourAgo)),
      count(db.from('sent_emails').select('id', { count: 'exact', head: true }).eq('campaign_id', camp.id).eq('variant', 0)),
      count(db.from('sent_emails').select('id', { count: 'exact', head: true }).eq('campaign_id', camp.id).eq('variant', 1)),
    ]);
    const { data: ci } = await db.from('campaign_inboxes').select('next_send_at').eq('campaign_id', camp.id).order('next_send_at').limit(60);
    const slots = ((ci ?? []) as { next_send_at: string }[]).map(r => r.next_send_at);
    return Response.json({ campaign: camp, enrollments: { pending, completed, error, sending, stopped }, sent, sent_last_hour: sentHour, variant_a: v0, variant_b: v1, inbox_slots: slots.length, next_slot: slots[0], last_slot: slots[slots.length - 1] });
  }

  const inboxes = await pickInboxes(db, exclude);
  const own = new Set(((await db.from('inboxes').select('email').eq('user_id', OWNER)).data as { email: string }[] | null ?? []).map(i => i.email.toLowerCase()));
  const taken = new Set<string>();
  const perList = [];
  for (const name of lists) perList.push(await pickContacts(db, name, cap, taken, own));
  const contacts = shuffle(perList.flatMap(l => l.picked));

  if (mode === 'plan') {
    const byCountry: Record<string, number> = {};
    for (const c of contacts) byCountry[c.custom_fields?.['country'] ?? '?'] = (byCountry[c.custom_fields?.['country'] ?? '?'] ?? 0) + 1;
    const sample = contacts.slice(0, 2).map(c => ({ email: c.email, subject: personalize(SUBJECT, c.custom_fields ?? {}), body: personalize(BODY_A, c.custom_fields ?? {}) }));
    const sigs: Record<string, number> = {};
    for (const i of inboxes) { const k = (i.signature ?? '').replace(/\s+/g, ' ').trim() || '(none)'; sigs[k] = (sigs[k] ?? 0) + 1; }
    const wc = (s: string) => s.trim().split(/\s+/).length;
    return Response.json({
      campaign: camp, contacts: contacts.length, brands_cleaned: contacts.filter(c => c.fixed).length, lists: perList.map(l => ({ list: l.listName, in_list: l.found, picked: l.picked.length, skipped: l.skipped })), by_country: byCountry,
      inboxes: inboxes.length, inbox_list: inboxes.map(i => `${i.email}${i.active ? '' : ' (paused)'}`), signatures: sigs,
      spam_check: { a: spamCheck(SUBJECT, BODY_A), b: spamCheck(SUBJECT, BODY_B) }, words: { a: wc(BODY_A), b: wc(BODY_B) }, sample,
      pacing: { interval_seconds: interval, window: `${startHour}-${endHour} ${timezone}`, per_inbox_per_hour: Math.round(3600 / interval), inboxes_total_per_hour: Math.round((3600 / interval) * inboxes.length) },
    });
  }

  if (mode === 'build') {
    if (camp && camp.state === 'active') return Response.json({ error: 'The campaign is already running; it was not changed.' }, { status: 409 });
    if (!inboxes.length || !contacts.length) return Response.json({ error: 'No inboxes or contacts to use.' }, { status: 400 });
    let id = camp?.id ?? '';
    if (!camp) {
      id = crypto.randomUUID();
      const { error } = await db.from('campaigns').insert({ id, user_id: OWNER, name: NAME, state: 'paused', timezone, days: [0, 1, 2, 3, 4, 5, 6], start_hour: startHour, end_hour: endHour, min_gap: 1, max_gap: 1, duration_minutes: Math.round((contacts.length * interval) / 60 / inboxes.length), interval_seconds: interval, send_target: null, ab_auto_winner: true, skip_contacted: true } as never);
      if (error) return Response.json({ step: 'campaign', error: error.message }, { status: 500 });
    } else {
      const { error } = await db.from('campaigns').update({ timezone, start_hour: startHour, end_hour: endHour, interval_seconds: interval } as never).eq('id', id);
      if (error) return Response.json({ step: 'campaign update', error: error.message }, { status: 500 });
    }
    await db.from('campaign_steps').delete().eq('campaign_id', id);
    const { error: e2 } = await db.from('campaign_steps').insert({ campaign_id: id, user_id: OWNER, position: 0, wait_days: 0, subject: SUBJECT, body: BODY_A, variants: [{ subject: SUBJECT, body: BODY_B }] } as never);
    if (e2) return Response.json({ step: 'steps', error: e2.message }, { status: 500 });
    await db.from('campaign_inboxes').delete().eq('campaign_id', id);
    const now = Date.now();
    const { error: e3 } = await db.from('campaign_inboxes').insert(inboxes.map((i, n) => ({ campaign_id: id, inbox_id: i.id, user_id: OWNER, next_send_at: new Date(now + Math.round((n * interval * 1000) / inboxes.length)).toISOString() })) as never);
    if (e3) return Response.json({ step: 'inboxes', error: e3.message }, { status: 500 });
    // Store the cleaned brand names the emails will use.
    for (const chunk of chunks(contacts.filter(c => c.fixed), 50)) await Promise.all(chunk.map(c => db.from('contacts').update({ custom_fields: c.custom_fields } as never).eq('id', c.id)));
    let enrolled = 0;
    for (const [n, chunk] of chunks(contacts, 400).entries()) {
      const { error: e4 } = await db.from('enrollments').upsert(chunk.map((c, k) => ({ campaign_id: id, contact_id: c.id, user_id: OWNER, due_at: new Date(now + (n * 400 + k) * 1000).toISOString(), status: 'pending', step_position: 0 })) as never, { onConflict: 'campaign_id,contact_id', ignoreDuplicates: true });
      if (e4) return Response.json({ step: 'enroll', error: e4.message, enrolled }, { status: 500 });
      enrolled += chunk.length;
    }
    return Response.json({ campaign: id, state: 'paused', inboxes: inboxes.length, enrolled, note: 'Built and paused. Nothing has been sent.' });
  }

  if (mode === 'launch') {
    if (!camp) return Response.json({ error: 'Build the campaign first.' }, { status: 400 });
    const [steps, cis, pending] = await Promise.all([
      db.from('campaign_steps').select('id', { count: 'exact', head: true }).eq('campaign_id', camp.id),
      db.from('campaign_inboxes').select('inbox_id', { count: 'exact', head: true }).eq('campaign_id', camp.id),
      db.from('enrollments').select('id', { count: 'exact', head: true }).eq('campaign_id', camp.id).eq('status', 'pending'),
    ]);
    if (!steps.count || !cis.count || !pending.count) return Response.json({ error: 'Not ready', steps: steps.count, inboxes: cis.count, pending: pending.count }, { status: 400 });
    // Each inbox slot starts staggered from this moment, so inboxes take turns. Contacts keep the mixed order set at build time.
    const now = Date.now();
    const { data: rows } = await db.from('campaign_inboxes').select('inbox_id').eq('campaign_id', camp.id);
    const ids = ((rows ?? []) as { inbox_id: string }[]).map(r => r.inbox_id);
    await Promise.all(ids.map((inbox, n) => db.from('campaign_inboxes').update({ next_send_at: new Date(now + Math.round((n * interval * 1000) / ids.length)).toISOString() } as never).eq('campaign_id', camp.id).eq('inbox_id', inbox)));
    const { error } = await db.from('campaigns').update({ state: 'active' } as never).eq('id', camp.id).in('state', ['draft', 'paused']);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ campaign: camp.id, state: 'active', pending: pending.count, inboxes: cis.count });
  }
  return Response.json({ error: 'mode must be plan, build, launch or status' }, { status: 400 });
}
