/** Pure helpers that turn a store's homepage + Shopify product data into personal email lines. No network here (easy to test). */

export type ScanProduct = { title: string; handle: string; product_type?: string; images?: unknown[] };
export type ScanInput = {
  company: string;
  homeHtml: string | null; // null = site could not be reached
  homeUrl?: string | undefined; // final URL after redirects
  products: ScanProduct[] | null; // null = /products.json not available (not Shopify or blocked)
  productHtml?: string | null; // first product page
  fields?: Record<string, string>; // what the lead file already told us (installedappsname, maincategories…)
};
export type ScanResult = {
  skip: '' | 'site down' | 'store locked' | 'no products' | 'no website';
  product: string; item: string; gaps: string[]; line: string;
  facts: { products: number; video: boolean; instagram: boolean; tiktok: boolean; facebook: boolean; youtube: boolean; reviews: boolean; whatsapp: boolean; blog: boolean };
};

const has = (html: string, re: RegExp) => re.test(html);
const hash = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const pick = <T,>(list: T[], seed: string) => list[hash(seed) % list.length]!;

const NOISE = /\b(20\d\d|new|hot|sale|best ?seller|free shipping|limited|upgraded?|premium|high quality|fashion|trendy|women'?s|men'?s|for (women|men|girls|boys)|unisex|1pc|1 pcs|pcs|set of \d+)\b/gi;

/** "2026 New Women's Sterling Silver Moonstone Ring Adjustable Gift" → "Sterling Silver Moonstone Ring" */
export function shortTitle(title: string) {
  const clean = title.replace(/[\[(【].*?[\])】]/g, ' ').replace(/[|,–—:-].*$/, ' ').replace(NOISE, ' ').replace(/[^\p{L}\p{N}&' ]/gu, ' ').replace(/\s+/g, ' ').trim();
  const words = clean.split(' ').filter(Boolean);
  if (!words.length || /[\u4e00-\u9fff]/.test(clean)) return '';
  const out = words.slice(0, 4);
  while (out.length > 1 && /^(no|non|with|for|and|the|of|in|to|a|an|&|\d+[a-z]*)$/i.test(out.at(-1)!)) out.pop();
  const result = out.join(' ');
  const real = out.filter(w => /^\p{L}{2,}$/u.test(w.replace(/['&]/g, '')));
  return real.length >= 2 && result.length >= 6 ? result : '';
}

/** A plural, lower-case noun for what they sell: "rings", "pet beds", "products". */
export function itemNoun(products: ScanProduct[], fields: Record<string, string> = {}) {
  const types = products.map(p => (p.product_type ?? '').trim()).filter(t => t && t.length < 30 && !/[\u4e00-\u9fff]/.test(t));
  const top = types.sort((a, b) => types.filter(t => t === b).length - types.filter(t => t === a).length)[0];
  let cat = top;
  if (!cat) {
    try { const list = JSON.parse(fields['maincategories'] ?? '[]') as string[]; cat = list.at(-1)?.split('/').at(-1)?.trim() ?? ''; } catch { cat = ''; }
  }
  if (!cat) return 'products';
  const lower = cat.toLowerCase().replace(/ & .*/, '');
  return /s$/.test(lower) || /(wear|jewelry|clothing|apparel|furniture|equipment|decor|care|bedding|lighting)$/.test(lower) ? lower : `${lower}s`;
}

export function analyzeStore(input: ScanInput): ScanResult {
  const home = input.homeHtml ?? '';
  const page = `${home}\n${input.productHtml ?? ''}`;
  const products = input.products ?? [];
  const apps = (input.fields?.['installedappsname'] ?? '').toLowerCase();
  const facts = {
    products: products.length,
    video: has(page, /<video\b|cdn\.shopify\.com\/videos|youtube\.com\/embed|player\.vimeo|media-type="video"|"media_type":"(video|external_video)"|product-media--video|\.mp4\b/i),
    instagram: has(home, /instagram\.com\/(?!p\/|explore)[a-z0-9_.]+/i),
    tiktok: has(home, /tiktok\.com\/@/i),
    facebook: has(home, /facebook\.com\/(?!sharer|plugins|tr\b)[a-z0-9.\-]+/i),
    youtube: has(home, /youtube\.com\/(@|c\/|channel\/|user\/)/i),
    reviews: has(page, /judge\.?me|loox|yotpo|stamped\.io|okendo|reviews\.io|rivyo|alireviews|ali-reviews|trustpilot|product-reviews|ryviu|kudobuzz|opinew/i) || /review|loox|judge/.test(apps),
    whatsapp: has(home, /wa\.me\/|api\.whatsapp\.com|whatsapp/i),
    blog: has(home, /href="[^"]*\/blogs\/[^"]+"/i),
  };
  const base = { product: '', item: 'products', gaps: [] as string[], line: '', facts };
  if (input.homeHtml === null) return { ...base, skip: 'site down' };
  if (/\/password\b/.test(input.homeUrl ?? '') || has(home, /template-password|password-page|id="password"[^>]*storefront|Opening soon|enter using password/i)) return { ...base, skip: 'store locked' };
  if (input.products !== null && products.length === 0) return { ...base, skip: 'no products' };

  const seed = input.company + (products[0]?.handle ?? '');
  const product = products.map(p => shortTitle(p.title)).find(Boolean) ?? '';
  const item = itemNoun(products, input.fields);
  const company = input.company.trim() || 'your store';

  const gaps: string[] = [];
  if (!facts.video) gaps.push(`there's no video on your product pages`);
  if (!facts.instagram && !facts.tiktok) gaps.push(`I couldn't find an Instagram or TikTok linked anywhere on the site`);
  else if (!facts.tiktok) gaps.push(`there's no TikTok linked, which is where most people find ${item} now`);
  if (!facts.reviews) gaps.push(`there are no customer reviews showing yet`);
  if (products.length > 0 && products.length < 6) gaps.push(`only a few products are live so far`);
  if (!facts.blog) gaps.push(`there's no blog pulling in Google traffic`);

  const opener = product
    ? pick([`I spent a few minutes on ${company} and looked at your ${product}.`, `I was going through ${company} earlier, mainly the ${product}.`, `I checked out ${company} today, especially your ${product}.`], seed)
    : pick([`I spent a few minutes going through ${company}.`, `I was looking through ${company} earlier today.`], seed);
  const good = pick(['The store looks clean', 'The product photos look good', 'Nice setup overall'], seed + 'g');
  const top = gaps.slice(0, 2);
  const line = top.length === 0
    ? `${opener} ${good}, and I had a couple of ideas to get more buyers to your ${item}.`
    : `${opener} ${good}, but ${top.length === 2 ? `${top[0]}, and ${top[1]}` : top[0]}.`;
  return { skip: '', product, item, gaps, line, facts };
}
