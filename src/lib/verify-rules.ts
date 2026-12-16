// Pure email checks used by deep verification (no network). Unit-tested in verify-rules.test.ts.

export const SYNTAX = /^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i;
export const ROLE = /^(info|admin|support|sales|contact|hello|help|office|team|billing|webmaster|marketing|hr|jobs|careers|orders|shop|store|customerservice|customercare|service|enquiries|inquiries|press|media|partners|wholesale)@/i;

export const DISPOSABLE = new Set(['mailinator.com', 'guerrillamail.com', '10minutemail.com', 'tempmail.com', 'temp-mail.org', 'yopmail.com', 'trashmail.com', 'getnada.com', 'sharklasers.com', 'dispostable.com', 'maildrop.cc', 'throwawaymail.com', 'fakeinbox.com', 'mintemail.com', 'mohmal.com', 'emailondeck.com', 'tempmailo.com', 'tempail.com', 'mailnesia.com', 'burnermail.io', 'spamgourmet.com', 'moakt.com', 'emailfake.com', 'tmpmail.org', 'mail.tm', 'guerrillamailblock.com', 'grr.la', 'mailpoof.com', 'inboxkitten.com', 'trbvm.com']);

/** Big free providers: their domains always exist, so we skip the website check for them. */
export const FREE_PROVIDERS = new Set(['gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.ca', 'yahoo.co.uk', 'yahoo.com.au', 'ymail.com', 'hotmail.com', 'hotmail.ca', 'hotmail.co.uk', 'outlook.com', 'live.com', 'live.ca', 'msn.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'protonmail.com', 'proton.me', 'gmx.com', 'zoho.com', 'bigpond.com', 'optusnet.com.au', 'shaw.ca', 'rogers.com', 'sympatico.ca', 'comcast.net', 'att.net', 'verizon.net', 'sbcglobal.net']);

/** Common misspellings of big providers — these always bounce. */
export const TYPO_DOMAINS: Record<string, string> = {
  'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gamil.com': 'gmail.com', 'gnail.com': 'gmail.com', 'gmail.co': 'gmail.com', 'gmail.con': 'gmail.com', 'gmail.cm': 'gmail.com', 'gmaill.com': 'gmail.com', 'gmal.com': 'gmail.com', 'gmail.om': 'gmail.com', 'gmail.comm': 'gmail.com', 'gmali.com': 'gmail.com', 'gmeil.com': 'gmail.com',
  'yaho.com': 'yahoo.com', 'yahooo.com': 'yahoo.com', 'yahoo.con': 'yahoo.com', 'yhoo.com': 'yahoo.com', 'yahoo.co': 'yahoo.com',
  'hotmial.com': 'hotmail.com', 'hotmai.com': 'hotmail.com', 'hotmail.con': 'hotmail.com', 'hotmal.com': 'hotmail.com', 'hotmil.com': 'hotmail.com', 'hotmail.co': 'hotmail.com',
  'outlok.com': 'outlook.com', 'outlook.con': 'outlook.com', 'outloo.com': 'outlook.com', 'icloud.con': 'icloud.com', 'iclod.com': 'icloud.com', 'icoud.com': 'icloud.com', 'aol.con': 'aol.com',
};

const PLACEHOLDER_DOMAINS = new Set(['example.com', 'example.org', 'example.net', 'domain.com', 'test.com', 'yourdomain.com', 'yourstore.com', 'mystore.com', 'company.com', 'website.com', 'sentry.io', 'wixpress.com', 'sentry-next.wixpress.com', 'myshopify.com', 'shopify.com', 'godaddy.com', 'squarespace.com', 'wix.com']);
const PLACEHOLDER_LOCAL = /^(test|example|email|your-?email|yourname|name|user|username|someone|john\.?doe|jane\.?doe|xxx+|asdf|null|undefined|sample|noreply|no-reply|donotreply|do-not-reply|mailer-daemon|postmaster|bounce[s]?)$/i;
const FILE_LIKE = /\.(png|jpe?g|gif|webp|svg|css|js|pdf)$/i;

/** Local-part rules of providers we know well. Returns false when the provider would never accept it. */
function providerAccepts(local: string, domain: string) {
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    const base = local.split('+')[0]!.replace(/\./g, '');
    return /^[a-z0-9]{6,30}$/i.test(base) && !/^\.|\.\.|\.$/.test(local.split('+')[0]!);
  }
  if (/^(yahoo|ymail)\./.test(domain)) return /^[a-z][a-z0-9._]{3,31}$/i.test(local);
  if (/^(hotmail|outlook|live|msn)\./.test(domain)) return /^[a-z][a-z0-9._-]{0,63}$/i.test(local);
  return true;
}

export type QuickCheck = 'bad_syntax' | 'typo_domain' | 'disposable' | 'placeholder' | 'role' | null;

/** Checks that need no network. null = passed (still needs the domain check). */
export function quickCheck(raw: string): QuickCheck {
  const email = raw.trim().toLowerCase();
  if (!SYNTAX.test(email) || email.length > 254) return 'bad_syntax';
  const [local, domain] = email.split('@') as [string, string];
  if (local.length > 64 || /^\.|\.\.|\.$/.test(local) || FILE_LIKE.test(email) || /^[0-9a-f]{24,}$/.test(local)) return 'bad_syntax';
  if (TYPO_DOMAINS[domain]) return 'typo_domain';
  if (DISPOSABLE.has(domain)) return 'disposable';
  if (PLACEHOLDER_DOMAINS.has(domain) || PLACEHOLDER_LOCAL.test(local)) return 'placeholder';
  if (!providerAccepts(local, domain)) return 'bad_syntax';
  if (ROLE.test(email)) return 'role';
  return null;
}

/** Mail-server names used by domain parking companies: such domains do not deliver mail to a real person. */
export const PARKED_MX = /(parkingcrew|sedoparking|bodis|above\.com|parklogic|dsredirection|h-email\.net|namebrightmail|afternic|dan\.com|hugedomains|uniregistrymarket|domainmarket|mx\.fakemx|localhost)/i;

/** Reads a store homepage and says whether the shop is closed / the domain is for sale. */
export function siteState(status: number, html: string): 'live' | 'closed' | 'parked' | 'down' {
  const text = html.slice(0, 60000).toLowerCase();
  if (/this store is unavailable|this shop is currently unavailable|sorry, this store is currently unavailable|store is closed permanently|this store does not exist|only one step left!|create an ecommerce website and sell online with shopify|there's no page at this address/.test(text)) return 'closed';
  if (/(this|the) domain (name )?(is|may be) for sale|buy this domain|domain is parked|parked free|hugedomains|dan\.com\/buy-domain|sedo domain parking|afternic|this domain has expired|domain has been registered/.test(text)) return 'parked';
  if (status === 402 || status === 410) return 'closed';
  if (status >= 500 || status === 0) return 'down';
  return 'live';
}

/** Maps a MillionVerifier result to our label. */
export function fromMillionVerifier(result: string): 'valid' | 'catch_all' | 'unknown' | 'mailbox_not_found' | 'disposable' | null {
  switch (result) {
    case 'ok': return 'valid';
    case 'catch_all': return 'catch_all';
    case 'unknown': return 'unknown';
    case 'invalid': return 'mailbox_not_found';
    case 'disposable': return 'disposable';
    default: return null; // 'error' → fall back to the free checks
  }
}

/** Labels that stop sending to a contact. */
export const INVALID_CHECKS = new Set(['bad_syntax', 'typo_domain', 'disposable', 'placeholder', 'no_domain', 'no_mail_server', 'parked_domain', 'store_closed', 'mailbox_not_found', 'bounced_before']);
