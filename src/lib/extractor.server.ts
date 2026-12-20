// Server-only: the Extractor. Opens a store's pages and finds every way to contact it,
// and finds the websites behind an email address (each one checked by opening the site).
import { findEmails, findPhones, findWhatsApp, findSocials, contactLinks, rankEmails, normalizeHost, FREE_MAIL, type Found } from './extractor';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
type Page = { url: string; status: number; html: string };

// Optional scraping service (ScraperAPI). Shopify blocks most cloud servers, so blocked pages are fetched through it.
let proxyKey: { key: string; at: number } | null = null;
async function scraperKey() {
  if (proxyKey && Date.now() - proxyKey.at < 60_000) return proxyKey.key;
  try {
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    const { data } = await (supabaseAdmin as unknown as import('@supabase/supabase-js').SupabaseClient).from('app_settings').select('scraper_api_key').not('scraper_api_key', 'is', null).neq('scraper_api_key', '').limit(1);
    proxyKey = { key: String((data?.[0] as { scraper_api_key?: string } | undefined)?.scraper_api_key ?? ''), at: Date.now() };
  } catch { proxyKey = { key: '', at: Date.now() }; }
  return proxyKey.key;
}
const blocked = (s: number) => s === 429 || s === 503 || s === 403 || s === 430;

async function viaProxy(url: string, ms = 60000): Promise<Page | null> {
  const key = await scraperKey();
  if (!key) return null;
  const r = await getOnce(`https://api.scraperapi.com/?api_key=${encodeURIComponent(key)}&url=${encodeURIComponent(url)}&keep_headers=false`, ms);
  return { ...r, url };
}

/** One request through the scraping service (null when none is set up). Used by the website scanner when a store blocks us. */
export async function proxied(url: string, ms = 12000) { return viaProxy(url, ms); }

export async function fetchPage(url: string) { return get(url, 15000); }

async function get(url: string, ms = 9000): Promise<Page> {
  const first = await getOnce(url, ms);
  if (!blocked(first.status)) return first;
  // Blocked: use the scraping service if one is set up, otherwise wait and try again a little later.
  const proxied = await viaProxy(url);
  if (proxied && proxied.status === 200) return proxied;
  for (let attempt = 0; attempt < 2; attempt++) {
    await new Promise(res => setTimeout(res, 3000 * (attempt + 1) + Math.random() * 1500));
    const r = await getOnce(url, ms);
    if (!blocked(r.status)) return r;
  }
  return proxied ?? first;
}

async function getOnce(url: string, ms = 9000): Promise<Page> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: 'follow', headers: { 'user-agent': UA, accept: 'text/html,application/json;q=0.9,*/*;q=0.8', 'accept-language': 'en-US,en;q=0.9' } });
    const html = res.ok ? (await res.text()).slice(0, 1_500_000) : '';
    return { url: res.url || url, status: res.status, html };
  } catch { return { url, status: 0, html: '' }; } finally { clearTimeout(timer); }
}

// Pages that usually hold a store's email: Shopify's own policy pages first (every Shopify store has them),
// then the usual contact/about/legal pages on any platform.
const STANDARD = [
  '/policies/contact-information', '/policies/privacy-policy', '/policies/refund-policy', '/policies/terms-of-service', '/policies/shipping-policy', '/policies/legal-notice',
  '/pages/contact', '/pages/contact-us', '/pages/about', '/pages/about-us', '/pages/faq', '/pages/faqs', '/pages/shipping', '/pages/returns', '/pages/impressum', '/pages/imprint', '/pages/wholesale',
  '/contact', '/contact-us', '/about', '/about-us', '/privacy-policy', '/privacy', '/terms', '/terms-and-conditions', '/imprint', '/impressum', '/legal', '/faq', '/support', '/kontakt',
];

export type Extracted = {
  input: string; site: string; store: string; reachable: boolean; platform: string;
  emails: ReturnType<typeof rankEmails>; phones: string[]; whatsapp: string[]; socials: Record<string, string>;
  pagesChecked: number; pagesWithEmail: string[]; note: string;
  facts?: { video: boolean; reviews: boolean };
};

export type ExtractOptions = { maxPages?: number; deep?: boolean; mode?: 'single' | 'quick' | 'deep'; focus?: 'all' | 'contact'; extra?: string[]; checkout?: boolean };

/** Shopify checkout: add one product to a cart, open the checkout and read the store's contact details there. */
async function checkoutPages(origin: string): Promise<Page[]> {
  const jar = new Map<string, string>();
  const keep = (res: Response) => {
    const h = res.headers as Headers & { getSetCookie?: () => string[] };
    const list = h.getSetCookie ? h.getSetCookie() : (res.headers.get('set-cookie') ?? '').split(/,(?=\s*[A-Za-z0-9_-]+=)/);
    for (const c of list) { const [kv] = c.split(';'); const i = kv?.indexOf('=') ?? -1; if (kv && i > 0) jar.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim()); }
  };
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const call = async (url: string, init: RequestInit = {}) => {
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal, redirect: 'manual', headers: { 'user-agent': UA, accept: 'text/html,application/json;q=0.9,*/*;q=0.8', cookie: cookie(), ...(init.headers ?? {}) } });
      keep(res); return res;
    } finally { clearTimeout(timer); }
  };
  const out: Page[] = [];
  try {
    const prod = await call(`${origin}/products.json?limit=10`);
    const products = prod.ok ? ((await prod.json()) as { products?: { variants?: { id: number; available?: boolean }[] }[] }).products ?? [] : [];
    const variant = products.flatMap(p => p.variants ?? []).find(v => v.available !== false) ?? products[0]?.variants?.[0];
    if (!variant) return out;
    await call(`${origin}/cart/add.js`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: [{ id: variant.id, quantity: 1 }] }) });
    let url = `${origin}/checkout`;
    for (let hop = 0; hop < 6; hop++) {
      const res = await call(url);
      const loc = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && loc) { url = new URL(loc, url).toString(); continue; }
      out.push({ url: res.url || url, status: res.status, html: res.ok ? (await res.text()).slice(0, 1_500_000) : '' });
      break;
    }
  } catch { /* checkout not reachable */ }
  return out;
}

export async function extractSite(input: string, opts: ExtractOptions = {}): Promise<Extracted> {
  const mode = opts.mode ?? (opts.deep ? 'deep' : 'quick');
  const host = normalizeHost(input);
  const empty: Extracted = { input, site: host, store: '', reachable: false, platform: '', emails: [], phones: [], whatsapp: [], socials: {}, pagesChecked: 0, pagesWithEmail: [], note: '' };
  if (!host || !host.includes('.')) return { ...empty, note: 'That doesn’t look like a website address.' };

  let home = await get(`https://${host}`);
  if (home.status !== 200 && !host.startsWith('www.')) { const alt = await get(`https://www.${host}`); if (alt.status === 200) home = alt; }
  if (home.status !== 200 && home.status !== 0) {
    // Home page blocked: the policy and contact pages often still open.
    const base = `https://${host.replace(/^www\./, '')}`;
    const tries = await Promise.all(['/policies/contact-information', '/policies/privacy-policy', '/pages/contact', '/pages/contact-us'].map(p => get(base + p, 8000)));
    const ok = tries.find(t => t.status === 200);
    if (ok) home = { ...ok, url: base + '/' };
  }
  if (home.status !== 200) return { ...empty, note: home.status === 0 ? 'The website could not be reached (it may be down or the address is wrong).' : `The website blocked the scan (error ${home.status}).${(await scraperKey()) ? '' : ' Add a ScraperAPI key in Settings to get past blocks like this.'}` };

  const origin = new URL(home.url).origin;
  const isShopify = /cdn\.shopify\.com|Shopify\.theme|myshopify\.com/i.test(home.html);
  const title = (/<meta[^>]+property="og:site_name"[^>]+content="([^"]+)"/i.exec(home.html)?.[1] ?? /<title[^>]*>([^<]+)/i.exec(home.html)?.[1] ?? '').trim();

  const found = new Map<string, Found>();
  const phones = new Set<string>(), whatsapp = new Set<string>();
  let socials: Record<string, string> = {};
  const pagesWithEmail = new Set<string>();
  const take = (page: Page) => {
    if (page.status !== 200 || !page.html) return;
    const path = new URL(page.url).pathname || '/';
    for (const { email, how } of findEmails(page.html)) {
      const f = found.get(email) ?? { value: email, pages: [], how: [] };
      if (!f.pages.includes(path)) f.pages.push(path);
      f.how.push(how);
      found.set(email, f);
      pagesWithEmail.add(path);
    }
    findPhones(page.html).forEach(p => phones.add(p));
    findWhatsApp(page.html).forEach(p => whatsapp.add(p));
    socials = { ...findSocials(page.html), ...socials };
  };
  take(home);

  const extra = (opts.extra ?? []).map(p => (p.startsWith('/') ? p : `/${p}`));
  const links = contactLinks(home.html, origin);
  const all = opts.focus === 'contact'
    ? [...extra, ...STANDARD.map(p => origin + p).filter(u => /contact|about|privacy|policies|imprint|impressum|legal|terms|kontakt/.test(u)), ...links]
    : [...extra.map(p => origin + p), ...STANDARD.slice(0, 8).map(p => origin + p), ...links, ...STANDARD.slice(8).map(p => origin + p)];
  const limit = mode === 'single' ? 0 : mode === 'deep' ? 40 : (opts.maxPages ?? 15);
  const queue = [...new Set(all.map(u => (u.startsWith('http') ? u : origin + u)))].filter(u => u !== origin && u !== `${origin}/`).slice(0, limit);
  let checked = 1;
  const ownDomain = new URL(origin).hostname.replace(/^www\./, '');
  const hasOwn = () => [...found.keys()].some(e => e.endsWith(`@${ownDomain}`));
  for (let i = 0; i < queue.length; i += 4) {
    const pages = await Promise.all(queue.slice(i, i + 4).map(u => get(u, 8000)));
    pages.forEach(take);
    checked += pages.length;
    if (hasOwn() && checked >= 9 && mode !== 'deep') break; // the store's own address found on its key pages: enough
  }

  // Checkout: add a product to a cart and read the checkout page (Shopify stores).
  let checkoutNote = '';
  if (isShopify && (opts.checkout || (mode === 'deep' && found.size === 0))) {
    const pages = await checkoutPages(origin);
    pages.forEach(take);
    checked += pages.length;
    checkoutNote = pages.some(p => p.status === 200) ? 'checkout checked' : 'checkout could not be opened';
  }

  const emails = rankEmails(found, new URL(origin).hostname);
  return {
    input, site: origin, store: title.replace(/\s*[|–-].*$/, '').slice(0, 80), reachable: true, platform: isShopify ? 'Shopify' : '',
    emails, phones: [...phones].slice(0, 8), whatsapp: [...whatsapp], socials, pagesChecked: checked, pagesWithEmail: [...pagesWithEmail],
    facts: {
      video: /<video\b|cdn\.shopify\.com\/videos|youtube\.com\/embed|player\.vimeo/i.test(home.html),
      reviews: /judge\.?me|loox|yotpo|stamped\.io|okendo|reviews\.io|trustpilot|ali-?reviews|rivyo/i.test(home.html),
    },
    note: [emails.length ? '' : 'No email is published on this website’s public pages. Try its Instagram/Facebook page or the contact form.', checkoutNote].filter(Boolean).join(' · '),
  };
}

/** Websites connected to an email address. Every candidate is opened and only counts as "confirmed" if the address is really on it. */
export async function findSitesForEmail(emailRaw: string, known: { website: string; company: string }[] = []) {
  const email = emailRaw.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(email)) return { email, sites: [], searched: '', note: 'That doesn’t look like an email address.' };
  const candidates = new Map<string, string>(); // host -> where we found the idea
  const domain = email.split('@')[1] ?? '';
  if (!FREE_MAIL.test(email)) candidates.set(domain, 'the email’s own domain');
  for (const k of known) { const h = normalizeHost(k.website); if (h) candidates.set(h, 'your contact lists'); }

  // Public web search for the exact address (two engines, whichever answers).
  const q = encodeURIComponent(`"${email}"`);
  const engines = ['duckduckgo', 'bing', 'mojeek'];
  const searches = await Promise.all([
    get(`https://html.duckduckgo.com/html/?q=${q}`, 9000),
    get(`https://www.bing.com/search?q=${q}&count=30`, 9000),
    get(`https://www.mojeek.com/search?q=${q}`, 9000),
  ]);
  const searched = searches.map((s, i) => `${engines[i]}: ${s.status === 200 ? 'ok' : s.status || 'no answer'}`).join(', ');
  const skip = /(duckduckgo|bing|mojeek|microsoft|google|facebook|instagram|linkedin|twitter|x\.com|youtube|tiktok|pinterest|reddit|wikipedia|amazon|ebay|aliexpress|alibaba|yelp|trustpilot|scamadviser|whois|emailrep|hunter\.io|rocketreach|zoominfo|apollo|signalhire|contactout|lusha)\./i;
  for (const s of searches) {
    for (const m of s.html.matchAll(/(?:uddg=|href=")(https?(?:%3A|:)(?:%2F|\/){2}[^"&]+)/gi)) {
      let u = m[1] ?? '';
      try { u = decodeURIComponent(u); const h = new URL(u).hostname.toLowerCase(); if (!skip.test(h) && !candidates.has(h)) candidates.set(h, 'web search'); } catch { /* skip */ }
    }
  }

  const hosts = [...candidates.entries()].slice(0, 12);
  const sites: { site: string; source: string; confirmed: boolean; store: string; foundOn: string[]; otherEmails: string[] }[] = [];
  for (let i = 0; i < hosts.length; i += 4) {
    const results = await Promise.all(hosts.slice(i, i + 4).map(async ([host, source]) => {
      const r = await extractSite(host, { maxPages: 18 });
      const hit = r.emails.find(e => e.email === email);
      return { site: r.site || host, source, confirmed: !!hit, store: r.store, foundOn: hit?.pages ?? [], otherEmails: r.emails.filter(e => e.email !== email).slice(0, 5).map(e => e.email), reachable: r.reachable };
    }));
    for (const r of results) if (r.reachable && (r.confirmed || r.source !== 'web search')) sites.push(r);
  }
  sites.sort((a, b) => Number(b.confirmed) - Number(a.confirmed));
  return { email, sites, searched, note: sites.length ? '' : 'No public website shows this address. Personal Gmail addresses are often only used privately, so there may be nothing public to find.' };
}
