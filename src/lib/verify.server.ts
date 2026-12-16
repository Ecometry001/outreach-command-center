// Deep email verification, run in small rounds (the list page calls it again until nothing is left).
//
// Every contact goes through, in order:
//   1. Never-send history: addresses that bounced before or are on the do-not-contact list.
//   2. Format rules: syntax, provider rules (e.g. Gmail names are 6–30 letters/digits), typo domains (gmial.com),
//      throwaway domains, placeholder addresses (test@, example.com, image file names scraped from sites).
//   3. Domain: does the domain exist, does it have a real mail server (not a null MX or a parking company's server).
//   4. Store: is the store's website closed (Shopify "store unavailable") or the domain for sale/expired.
//   5. Mailbox (optional, with a MillionVerifier key in Settings): asks the recipient's mail server whether that exact
//      mailbox exists, and flags catch-all domains. This cannot be done from the app's own servers, which may not
//      open mail port 25.
// Domain and website results are cached for 14 days and shared, so big lists get faster as they go.
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin as admin } from '@/integrations/supabase/client.server';
import { quickCheck, FREE_PROVIDERS, PARKED_MX, siteState, fromMillionVerifier, INVALID_CHECKS } from './verify-rules';

type DomainResult = { dns: 'ok' | 'no_domain' | 'no_mail_server'; site: 'live' | 'closed' | 'parked' | 'down' | 'skipped'; mx: string };
const CACHE_DAYS = 14;

async function dns(name: string, type: 'MX' | 'A') {
  const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error('DNS lookup failed');
  return await res.json() as { Status: number; Answer?: { type: number; data: string }[] };
}

async function checkDomain(domain: string): Promise<DomainResult> {
  const mx = await dns(domain, 'MX');
  if (mx.Status === 3) return { dns: 'no_domain', site: 'skipped', mx: '' };
  if (mx.Status !== 0) throw new Error('DNS server error'); // SERVFAIL etc. → try again next round
  const hosts = (mx.Answer ?? []).filter(a => a.type === 15).map(a => a.data.replace(/^\d+\s+/, '').replace(/\.$/, '').toLowerCase());
  let result: DomainResult;
  if (hosts.length && hosts.every(h => h === '' || h === '.')) result = { dns: 'no_mail_server', site: 'skipped', mx: '' }; // "null MX": domain says it takes no mail
  else if (hosts.length && hosts.every(h => PARKED_MX.test(h))) result = { dns: 'no_mail_server', site: 'parked', mx: hosts[0]! };
  else if (hosts.length) result = { dns: 'ok', site: 'skipped', mx: hosts[0]! };
  else {
    const a = await dns(domain, 'A');
    result = a.Answer?.some(r => r.type === 1) ? { dns: 'ok', site: 'skipped', mx: '' } : { dns: 'no_mail_server', site: 'skipped', mx: '' };
  }
  if (result.dns === 'ok' && !FREE_PROVIDERS.has(domain)) result.site = await checkSite(domain);
  return result;
}

async function checkSite(domain: string): Promise<DomainResult['site']> {
  for (const host of [domain, `www.${domain}`]) {
    try {
      const res = await fetch(`https://${host}/`, { redirect: 'follow', signal: AbortSignal.timeout(6000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; OutreacherVerify/1.0)', accept: 'text/html' } });
      const html = (res.headers.get('content-type') ?? '').includes('html') ? await res.text() : '';
      const state = siteState(res.status, html);
      if (state !== 'down' || host !== domain) return state;
    } catch { if (host !== domain) return 'down'; }
  }
  return 'down';
}

async function mailboxCheck(key: string, email: string) {
  const res = await fetch(`https://api.millionverifier.com/api/v3/?api=${encodeURIComponent(key)}&email=${encodeURIComponent(email)}&timeout=10`, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`MillionVerifier HTTP ${res.status}`);
  const json = await res.json() as { result?: string; error?: string };
  if (json.error) throw new Error(json.error);
  return fromMillionVerifier(json.result ?? '');
}

/** Runs one round of deep verification on a list. */
export async function deepVerify(db: SupabaseClient, userId: string, listId: string) {
  const { data: settings } = await db.from('app_settings').select('verifier_api_key').eq('user_id', userId).maybeSingle();
  let key = ((settings as { verifier_api_key?: string } | null)?.verifier_api_key ?? '').trim();
  const batch = key ? 40 : 250;
  const { data: rows, error } = await db.from('contacts').select('id,email').eq('list_id', listId).eq('status', 'active').is('deep_checked_at', null).limit(batch);
  if (error) throw new Error(error.message);
  const contacts = (rows ?? []) as { id: string; email: string }[];
  const label = new Map<string, string>();
  let keyProblem = '';

  // 1. Bounced before / do-not-contact.
  const emails = [...new Set(contacts.map(c => c.email.toLowerCase()))];
  const blocked = new Set<string>();
  for (let i = 0; i < emails.length; i += 200) {
    const { data } = await db.from('suppressions').select('value').eq('user_id', userId).in('value', emails.slice(i, i + 200));
    for (const r of (data ?? []) as { value: string }[]) blocked.add(r.value.toLowerCase());
  }
  // 2. Format rules.
  const needDomain: { id: string; email: string; domain: string; role: boolean }[] = [];
  for (const c of contacts) {
    const email = c.email.toLowerCase();
    if (blocked.has(email)) { label.set(c.id, 'bounced_before'); continue; }
    const quick = quickCheck(email);
    if (quick && quick !== 'role') { label.set(c.id, quick); continue; }
    needDomain.push({ id: c.id, email, domain: email.split('@')[1]!, role: quick === 'role' });
  }
  // 3 + 4. Domain and store, from the shared cache first.
  const domains = [...new Set(needDomain.map(c => c.domain))];
  const known = new Map<string, DomainResult>();
  const since = new Date(Date.now() - CACHE_DAYS * 86400000).toISOString();
  for (let i = 0; i < domains.length; i += 200) {
    const { data } = await admin.from('domain_checks' as never).select('domain,dns,site,mx').in('domain', domains.slice(i, i + 200)).gte('checked_at', since);
    for (const r of (data ?? []) as unknown as ({ domain: string } & DomainResult)[]) known.set(r.domain, r);
  }
  const fresh = domains.filter(d => !known.has(d)).slice(0, key ? 10 : 25); // stays within the server's per-request network budget
  const found: ({ domain: string } & DomainResult)[] = [];
  await Promise.all(fresh.map(async d => { try { const r = await checkDomain(d); known.set(d, r); found.push({ domain: d, ...r }); } catch { /* retried next round */ } }));
  if (found.length) await admin.from('domain_checks' as never).upsert(found.map(f => ({ ...f, checked_at: new Date().toISOString() })) as never);

  // 5. Mailbox check for what passed (optional).
  const toMailbox: typeof needDomain = [];
  for (const c of needDomain) {
    const d = known.get(c.domain);
    if (!d) continue; // domain not checked yet → next round
    if (d.dns === 'no_domain') label.set(c.id, 'no_domain');
    else if (d.dns === 'no_mail_server') label.set(c.id, d.site === 'parked' ? 'parked_domain' : 'no_mail_server');
    else if (d.site === 'closed') label.set(c.id, 'store_closed');
    else if (d.site === 'parked') label.set(c.id, 'parked_domain');
    else if (key) toMailbox.push(c);
    else label.set(c.id, c.role ? 'role' : 'valid');
  }
  for (let i = 0; i < toMailbox.length && key; i += 10) {
    await Promise.all(toMailbox.slice(i, i + 10).map(async c => {
      try {
        const r = await mailboxCheck(key, c.email);
        label.set(c.id, r === 'valid' && c.role ? 'role' : r ?? (c.role ? 'role' : 'valid'));
      } catch (e) {
        keyProblem = e instanceof Error ? e.message : String(e);
        key = ''; // stop using the key this round; the rest get the free result
        label.set(c.id, c.role ? 'role' : 'valid');
      }
    }));
  }
  for (const c of toMailbox) if (!label.has(c.id)) label.set(c.id, c.role ? 'role' : 'valid');

  // Save.
  const groups = new Map<string, string[]>();
  for (const [id, check] of label) groups.set(check, [...(groups.get(check) ?? []), id]);
  const now = new Date().toISOString();
  for (const [check, ids] of groups) {
    const invalid = INVALID_CHECKS.has(check);
    for (let i = 0; i < ids.length; i += 200) {
      const { error: e } = await db.from('contacts').update({ email_check: check, deep_checked_at: now, ...(invalid ? { status: check === 'bounced_before' ? 'bounced' : 'invalid' } : {}) } as never).in('id', ids.slice(i, i + 200));
      if (e) throw new Error(e.message);
    }
  }
  const { count } = await db.from('contacts').select('id', { count: 'exact', head: true }).eq('list_id', listId).eq('status', 'active').is('deep_checked_at', null);
  const tally = (names: string[]) => names.reduce((n, k) => n + (groups.get(k)?.length ?? 0), 0);
  return {
    checked: label.size,
    invalid: [...groups].filter(([k]) => INVALID_CHECKS.has(k)).reduce((n, [, v]) => n + v.length, 0),
    risky: tally(['role', 'catch_all', 'unknown']),
    closed: tally(['store_closed', 'parked_domain', 'no_domain', 'no_mail_server']),
    mailboxes: tally(['mailbox_not_found']),
    deep: !!key || !!keyProblem,
    keyProblem,
    remaining: count ?? 0,
  };
}
