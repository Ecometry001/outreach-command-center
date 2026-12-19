/** Pure helpers for the Extractor: pull emails, phones and social links out of page HTML. No network here (easy to test). */

const JUNK_EMAIL = /(\.(png|jpe?g|gif|webp|svg|css|js|ico)$)|(^(example|email|your|you|name|user|test|info@example|someone|john|jane)@)|(@(example|domain|email|yourdomain|yourstore|mysite|sentry|sentry-next|wixpress|sentry\.wixpress)\.)|(@[0-9]x\.)|(\.(example|test|invalid)$)|(^[0-9a-f]{20,}@)|(@(2x|3x)\b)/i;
const NOREPLY = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounce)/i;

export type Found = { value: string; pages: string[]; how: string[] };

/** Cloudflare "email protection" hides addresses in data-cfemail="…"; this reverses it. */
export function decodeCfEmail(hex: string) {
  try {
    const key = parseInt(hex.slice(0, 2), 16);
    let out = '';
    for (let i = 2; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
    return out;
  } catch { return ''; }
}

const decodeEntities = (s: string) => s
  .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCharCode(parseInt(n, 16)))
  .replace(/&(amp|commat);/g, (m) => (m === '&commat;' ? '@' : '&'))
  .replace(/\\u0040/gi, '@').replace(/%40/g, '@');

export function cleanEmail(raw: string) {
  const e = raw.trim().replace(/^mailto:/i, '').replace(/[?#].*$/, '').replace(/[.,;:)\]>'"]+$/, '').toLowerCase();
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}$/.test(e)) return '';
  if (JUNK_EMAIL.test(e) || e.length > 80) return '';
  return e;
}

/** Every email in a page: mailto links, plain text, JSON-LD, Cloudflare-protected and "name [at] site [dot] com" forms. */
export function findEmails(html: string): { email: string; how: string }[] {
  const out: { email: string; how: string }[] = [];
  const add = (raw: string, how: string) => { const e = cleanEmail(raw); if (e) out.push({ email: e, how }); };
  const text = decodeEntities(html);
  for (const m of text.matchAll(/mailto:([^"'?\s<>]+)/gi)) add(decodeURIComponent(m[1] ?? ''), 'mailto link');
  for (const m of html.matchAll(/data-cfemail="([0-9a-f]+)"/gi)) add(decodeCfEmail(m[1] ?? ''), 'protected email');
  for (const m of html.matchAll(/\/cdn-cgi\/l\/email-protection#([0-9a-f]+)/gi)) add(decodeCfEmail(m[1] ?? ''), 'protected email');
  for (const m of text.matchAll(/"email"\s*:\s*"([^"]+)"/gi)) add(m[1] ?? '', 'store data');
  const visible = text.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');
  for (const m of visible.matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}/gi)) add(m[0], 'page text');
  for (const m of visible.matchAll(/([a-z0-9._%+-]+)\s*[[(]\s*at\s*[\])]\s*([a-z0-9-]+)\s*(?:[[(]\s*dot\s*[\])]|\.)\s*([a-z]{2,24})/gi)) add(`${m[1]}@${m[2]}.${m[3]}`, 'written out');
  // Emails inside scripts (themes often keep the store email in settings JSON).
  for (const m of text.matchAll(/["'\s]([a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,24})["'\s]/gi)) add(m[1] ?? '', 'page code');
  return out;
}

export function findPhones(html: string) {
  const out = new Set<string>();
  for (const m of html.matchAll(/href="tel:([^"]+)"/gi)) { const p = decodeURIComponent(m[1] ?? '').replace(/[^\d+]/g, ''); if (p.replace(/\D/g, '').length >= 7) out.add(p); }
  const visible = decodeEntities(html).replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ');
  for (const m of visible.matchAll(/(?:phone|tel|call|telefon|téléphone|whatsapp|mobile)[^\d+]{0,20}(\+?\d[\d\s().-]{7,18}\d)/gi)) out.add((m[1] ?? '').replace(/[^\d+]/g, ''));
  return [...out].filter(p => p.replace(/\D/g, '').length >= 7 && p.replace(/\D/g, '').length <= 15);
}

export function findWhatsApp(html: string) {
  const out = new Set<string>();
  for (const m of html.matchAll(/(?:wa\.me\/|api\.whatsapp\.com\/send\?phone=|whatsapp:\/\/send\?phone=)\+?(\d{7,15})/gi)) out.add(`+${m[1]}`);
  return [...out];
}

const SOCIAL: [string, RegExp][] = [
  ['Instagram', /https?:\/\/(?:www\.)?instagram\.com\/(?!p\/|explore|reel\/|accounts|sharer)([a-z0-9_.]{2,30})/gi],
  ['TikTok', /https?:\/\/(?:www\.)?tiktok\.com\/@([a-z0-9_.]{2,30})/gi],
  ['Facebook', /https?:\/\/(?:www\.|m\.)?facebook\.com\/(?!sharer|share|plugins|tr\b|dialog|login|policies)([a-z0-9.\-]{2,60})/gi],
  ['YouTube', /https?:\/\/(?:www\.)?youtube\.com\/((?:@|c\/|channel\/|user\/)[a-z0-9_.\-]{2,60})/gi],
  ['Pinterest', /https?:\/\/(?:[a-z]{2}\.|www\.)?pinterest\.[a-z.]+\/(?!pin\/)([a-z0-9_]{2,30})/gi],
  ['X', /https?:\/\/(?:www\.)?(?:twitter|x)\.com\/(?!share|intent|home)([a-z0-9_]{2,30})/gi],
  ['LinkedIn', /https?:\/\/(?:[a-z]{2}\.|www\.)?linkedin\.com\/(company\/[a-z0-9_\-]{2,80}|in\/[a-z0-9_\-]{2,80})/gi],
  ['Snapchat', /https?:\/\/(?:www\.)?snapchat\.com\/add\/([a-z0-9_.\-]{2,30})/gi],
];
export function findSocials(html: string) {
  const out: Record<string, string> = {};
  for (const [name, re] of SOCIAL) for (const m of html.matchAll(re)) { if (!out[name]) out[name] = m[0].replace(/\/+$/, ''); }
  return out;
}

/** Links on the page worth opening to find contact details (same site only). */
export function contactLinks(html: string, origin: string) {
  const out = new Set<string>();
  for (const m of html.matchAll(/href="([^"#]+)"/gi)) {
    const href = m[1] ?? '';
    if (!/contact|about|privacy|policy|policies|terms|imprint|impressum|legal|faq|support|help|shipping|refund|return|kontakt|mentions|aviso|contatti|contacto|customer-service|wholesale/i.test(href)) continue;
    try { const u = new URL(href, origin); if (u.origin === origin && !/\.(jpe?g|png|gif|pdf|css|js)$/i.test(u.pathname)) out.add(u.origin + u.pathname); } catch { /* bad link */ }
  }
  return [...out];
}

/** Rank emails: same domain as the store first, then emails seen on more pages / contact & policy pages. */
export function rankEmails(found: Map<string, Found>, host: string) {
  const root = host.replace(/^www\./, '').split('.').slice(-2).join('.');
  return [...found.values()].map(f => {
    const domain = f.value.split('@')[1] ?? '';
    const sameSite = domain === root || domain.endsWith(`.${root}`) || root.startsWith(domain.split('.')[0] ?? '#');
    const onKeyPage = f.pages.some(p => /contact|privacy|policies|terms|imprint|impressum|legal|refund|shipping/i.test(p));
    const score = (sameSite ? 50 : 0) + (onKeyPage ? 20 : 0) + Math.min(f.pages.length, 5) * 5 + (f.how.includes('mailto link') ? 10 : 0) - (NOREPLY.test(f.value) ? 60 : 0);
    return { email: f.value, score, sameSite, noReply: NOREPLY.test(f.value), pages: f.pages, how: [...new Set(f.how)] };
  }).sort((a, b) => b.score - a.score);
}

export const FREE_MAIL = /@(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|aol|qq|163|126|yeah|sina|foxmail|proton|protonmail|gmx|mail|yandex|zoho)\./i;

export function normalizeHost(input: string) {
  return input.trim().replace(/^https?:\/\//i, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').toLowerCase();
}
