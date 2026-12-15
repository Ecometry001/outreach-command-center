// Reads lead files (CSV/TSV from StoreIndex, Excel exports, etc.) and pasted text, and turns them into contacts.
// Every email in every cell is found, even several in one cell ("info@x.com, owner@x.com" or "Validated email: a@b.com").

export type LeadContact = { email: string; first_name: string; last_name: string; company: string; website: string; custom_fields: Record<string, string> };
export type Mapping = 'email' | 'first_name' | 'last_name' | 'full_name' | 'company' | 'website' | 'custom' | 'skip';
export type ImportStats = { rows: number; rowsWithEmail: number; rowsWithout: number; emailsFound: number; contacts: number; duplicates: number };

const EMAIL = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}/g;
const JUNK = /\.(png|jpe?g|gif|webp|svg|bmp|ico|css|js)$|@(\d+x|example\.(com|org)|domain\.com|email\.com|yourdomain\.|yourstore\.|sentry|wixpress\.com|sentry\.io|test\.com)|^(test|example|your-?email|name|email|user)@|\.(png|jpe?g)@/i;
const ROLE = /^(info|support|sales|hello|contact|admin|help|service|customerservice|customer\.service|cs|team|office|orders?|shop|store|enquiries|inquiries|care|marketing|billing|accounts?|returns|noreply|no-reply)@/i;
const FREEMAIL = /@(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|mac|aol|proton|protonmail|gmx|mail|zoho|yandex|qq|163|126)\./i;

export const isRoleEmail = (email: string) => ROLE.test(email);

/** All valid-looking emails in a piece of text, in order, lowercased, without junk like image file names. */
export function extractEmails(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(EMAIL)) {
    const email = m[0].replace(/^[.'-]+|[.'-]+$/g, '').toLowerCase();
    if (email.length > 254 || JUNK.test(email) || email.includes('..')) continue;
    if (!out.includes(email)) out.push(email);
  }
  return out;
}

/** Splits CSV/TSV text into rows. Detects comma, semicolon or tab; handles quotes, line breaks inside quotes and a BOM. */
export function parseTable(input: string): string[][] {
  const text = input.replace(/^﻿/, '');
  const firstLine = text.slice(0, text.search(/\r?\n/) === -1 ? text.length : text.search(/\r?\n/));
  const counts = { ',': (firstLine.match(/,/g) ?? []).length, ';': (firstLine.match(/;/g) ?? []).length, '\t': (firstLine.match(/\t/g) ?? []).length };
  const delimiter = (Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[1] ?? 0) > 0 ? (Object.entries(counts).sort((a, b) => b[1] - a[1])[0]![0]) : ',';
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += c;
    } else if (c === '"' && cell.trim() === '') { quoted = true; cell = ''; }
    else if (c === delimiter) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); if (row.some(v => v.trim())) rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  row.push(cell); if (row.some(v => v.trim())) rows.push(row);
  return rows; // an unclosed quote just ends at the end of the file instead of failing the whole import
}

/** Best guess of what a column holds, from its header. */
export function guessColumn(header: string, headers: string[]): Mapping {
  const h = header.toLowerCase().replace(/[^a-z]/g, '');
  const hasStoreColumn = headers.some(x => /domain|website|url|store|shop/i.test(x));
  if (h.includes('email') || h === 'mail' || h.includes('emails')) return 'email';
  if (h.includes('contact') && !h.includes('name')) return 'email'; // StoreIndex "Contacts and socials" holds the emails
  if (h === 'firstname' || h === 'first' || h === 'fname' || h === 'givenname') return 'first_name';
  if (h === 'lastname' || h === 'last' || h === 'surname' || h === 'lname' || h === 'familyname') return 'last_name';
  if (h === 'fullname' || h === 'contactname' || h === 'ownername' || h === 'owner' || h === 'person') return 'full_name';
  if (h === 'name') return hasStoreColumn ? 'company' : 'full_name';
  if (h.includes('company') || h.includes('storename') || h.includes('shopname') || h.includes('brand') || h.includes('business') || h === 'store' || h === 'shop' || h === 'title') return 'company';
  if (h.includes('website') || h.includes('url') || h.includes('domain') || h === 'site' || h === 'link' || h.includes('storelink')) return 'website';
  return 'custom';
}

const fieldKey = (header: string, i: number) => (header || `field_${i + 1}`).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || `field_${i + 1}`;
const host = (url: string) => url.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#\s]/)[0] ?? '';

/** Ranks emails for "one per store": validated > plain > unvalidated; matching the store's own domain and personal (not info@) addresses first. */
function rankEmails(cells: { text: string; header: string }[], storeHost: string) {
  const found: { email: string; score: number; order: number }[] = [];
  let order = 0;
  for (const { text, header } of cells) {
    const headerScore = /unvalid|unverif|guess/i.test(header) ? 2 : /valid|verif/i.test(header) ? 0 : 1;
    for (const segment of text.split(/[,;\n|]+/)) {
      const segScore = /unvalid|unverif/i.test(segment) ? 2 : /valid|verif/i.test(segment) ? 0 : headerScore;
      for (const email of extractEmails(segment)) {
        const domain = email.split('@')[1] ?? '';
        let score = segScore;
        if (storeHost && (domain === storeHost || storeHost.endsWith(`.${domain}`) || domain.endsWith(`.${storeHost}`))) score -= 0.4;
        if (isRoleEmail(email)) score += 0.3;
        const existing = found.find(f => f.email === email);
        if (existing) existing.score = Math.min(existing.score, score);
        else found.push({ email, score, order: order++ });
      }
    }
  }
  return found.sort((a, b) => a.score - b.score || a.order - b.order).map(f => f.email);
}

/** Turns table rows into contacts. "best" = one email per store (the most likely owner/inbox), "all" = every email becomes a contact. */
export function buildLeads(rows: string[][], map: Mapping[], mode: 'best' | 'all'): { contacts: LeadContact[]; stats: ImportStats } {
  const headers = rows[0] ?? [];
  const data = rows.slice(1);
  const emailCols = map.flatMap((m, i) => (m === 'email' ? [i] : []));
  const seen = new Set<string>();
  const contacts: LeadContact[] = [];
  let rowsWithEmail = 0, emailsFound = 0, duplicates = 0;
  for (const r of data) {
    const value = (i: number) => (r[i] ?? '').trim();
    const pick = (m: Mapping) => map.flatMap((x, i) => (x === m && value(i) ? [value(i)] : []))[0] ?? '';
    const website = pick('website');
    const storeHost = host(website);
    // Emails from the email columns; if none are marked (or they're empty), look in every cell of the row.
    let emails = rankEmails(emailCols.map(i => ({ text: value(i), header: headers[i] ?? '' })), storeHost);
    if (!emails.length) emails = rankEmails(r.map((t, i) => ({ text: (t ?? '').trim(), header: headers[i] ?? '' })), storeHost);
    if (!emails.length) continue;
    rowsWithEmail++; emailsFound += emails.length;
    let first = pick('first_name'), last = pick('last_name');
    const full = pick('full_name');
    if (full && !first) { const parts = full.split(/\s+/); first = parts[0] ?? ''; if (!last) last = parts.slice(1).join(' '); }
    const custom_fields: Record<string, string> = {};
    map.forEach((m, i) => { if (m === 'custom' && value(i) && Object.keys(custom_fields).length < 40) custom_fields[fieldKey(headers[i] ?? '', i)] = value(i).slice(0, 1000); });
    const base = { first_name: first.slice(0, 300), last_name: last.slice(0, 300), company: pick('company').slice(0, 300), custom_fields };
    for (const email of mode === 'best' ? emails.slice(0, 1) : emails) {
      if (seen.has(email)) { duplicates++; continue; }
      seen.add(email);
      const domain = email.split('@')[1] ?? '';
      contacts.push({ email, ...base, website: (website || (FREEMAIL.test(email) ? '' : domain)).slice(0, 2000) });
    }
  }
  return { contacts, stats: { rows: data.length, rowsWithEmail, rowsWithout: data.length - rowsWithEmail, emailsFound, contacts: contacts.length, duplicates } };
}

/** A pasted or uploaded plain list: every email anywhere in the text. */
export function buildEmailList(text: string): { contacts: LeadContact[]; found: number } {
  const emails = extractEmails(text);
  return { found: emails.length, contacts: emails.map(email => ({ email, first_name: '', last_name: '', company: '', website: FREEMAIL.test(email) ? '' : (email.split('@')[1] ?? ''), custom_fields: {} })) };
}
