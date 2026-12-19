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
  store: string; product: string; item: string; gaps: string[]; line: string;
  facts: { products: number; video: boolean; instagram: boolean; tiktok: boolean; facebook: boolean; youtube: boolean; reviews: boolean; whatsapp: boolean; blog: boolean };
};

const has = (html: string, re: RegExp) => re.test(html);
const hash = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const pick = <T,>(list: T[], seed: string) => list[hash(seed) % list.length]!;

const NOISE = /\b(20\d\d|new|hot|sale|christmas|xmas|black friday|exclusive|price|deal|deals|offer|time limited|gift ideas?|best ?seller|free shipping|limited|upgraded?|premium|high quality|fashion|trendy|women'?s|men'?s|for (women|men|girls|boys)|unisex|1pc|1 pcs|pcs|set of \d+)\b/gi;

/** "2026 New Women's Sterling Silver Moonstone Ring Adjustable Gift" → "Sterling Silver Moonstone Ring" */
const ADDON = /shipping|protection|insurance|processing|priorit|gift ?card|\btip\b|warranty|route|deposit|custom (order|link)|test product|sample|e-?gift|donation/i;
const CONNECT = /^(no|non|with|for|and|the|of|in|to|a|an|&|or|by|on)$/i;

/** "2026 New Women's Sterling Silver Moonstone Ring Adjustable Gift" → "Sterling Silver Moonstone Ring Adjustable" */
export function shortTitle(title: string, company = '') {
  if (ADDON.test(title) || /\d+\s*%|\boff\b/i.test(title)) return '';
  const clean = title.replace(/[\[(【].*?[\])】]/g, ' ').replace(/\s[-–—|:/]\s.*$|[|,–—:/].*$/, ' ').replace(/-/g, ' ').replace(NOISE, ' ').replace(/[^\p{L}\p{N}&' ]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!clean || /[^\p{Script=Latin}\p{N}&' ]/u.test(clean)) return '';
  let words = clean.split(' ').filter(w => w && !/\d/.test(w));
  const brand = company.toLowerCase().replace(/[^a-z0-9]/g, '');
  while (words.length > 2 && (words[0]!.toLowerCase() === brand || (/^[A-Z]{3,}$/.test(words[0]!) && words[1] !== '&'))) words = words.slice(1);
  const out = words.slice(0, 5);
  while (out.length > 1 && CONNECT.test(out.at(-1)!)) out.pop();
  while (out.length > 1 && CONNECT.test(out[0]!)) out.shift();
  const result = out.join(' ');
  const real = out.filter(w => /^\p{L}{2,}$/u.test(w.replace(/['&]/g, '')));
  const cut = words.length > out.length;
  return real.length >= (cut ? 3 : 2) && result.length >= 6 ? result : '';
}

const NOT_A_NOUN = /^(hot|sale|sales|main|mains|new|default|all|other|others|health|kitchen|home|beauty|gift|gifts|product|products|best|top|trending|congruent|shop|store|collection|general|misc|featured|clearance|deal|deals|uncategorized|simple|physical|digital|variant|item|items|goods|accessory|daily|life|lifestyle|household|outdoor|electronic|electronics)$/i;
const plural = (w: string) => /(wear|jewelry|jewellery|clothing|apparel|furniture|equipment|decor|care|bedding|lighting|skincare|footwear|luggage|hair)$/.test(w) ? w : /[a-z]{4,}ing$/.test(w) && !/(ring|wing|string|sling)$/.test(w) ? `${w} products` : /s$/.test(w) ? w : /(x|ch|sh)$/.test(w) ? `${w}es` : /[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`;

/** A plural, lower-case noun for what they sell: "rings", "pet beds", "products". */
export function itemNoun(products: ScanProduct[], fields: Record<string, string> = {}) {
  const ok = (t: string) => { const w = t.trim().toLowerCase().replace(/ & .*/, ''); const parts = w.split(/\s+/); return parts.length <= 2 && parts.every(p => /^[a-z]{3,}$/.test(p) && !NOT_A_NOUN.test(p)) ? w : ''; };
  const types = products.map(p => ok(p.product_type ?? '')).filter(Boolean);
  const top = types.sort((a, b) => types.filter(t => t === b).length - types.filter(t => t === a).length)[0];
  let cat = top ?? '';
  if (!cat) {
    try { const list = JSON.parse(fields['maincategories'] ?? '[]') as string[]; cat = ok(list.at(-1)?.split('/').at(-1) ?? ''); } catch { cat = ''; }
  }
  if (!cat) return 'products';
  const words = cat.split(' ');
  return [...words.slice(0, -1), plural(words.at(-1)!)].join(' ');
}

/** Store's display name: their own name, or their domain when the name is a Shopify default / not in English letters. */
export function storeName(company: string, host = '') {
  const c = company.replace(/[™®©]/g, '').trim();
  if (c && !/[\u4e00-\u9fff]/.test(c) && !/^(my store|store|shop|my shop|home|default)$/i.test(c)) return /^[a-z]/.test(c) ? c[0]!.toUpperCase() + c.slice(1) : c;
  const d = host.replace(/^www\./, '').split('.')[0] ?? '';
  return d ? d[0]!.toUpperCase() + d.slice(1) : 'your store';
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
  const base = { store: storeName(input.company, (input.homeUrl ?? '').replace(/^https?:\/\//, '').replace(/\/.*$/, '')), product: '', item: 'products', gaps: [] as string[], line: '', facts };
  if (input.homeHtml === null) return { ...base, skip: 'site down' };
  if (/\/password\b/.test(input.homeUrl ?? '') || has(home, /template-password|password-page|id="password"[^>]*storefront|Opening soon|enter using password/i)) return { ...base, skip: 'store locked' };
  if (input.products !== null && products.length === 0) return { ...base, skip: 'no products' };

  const seed = input.company + (products[0]?.handle ?? '');
  const company = storeName(input.company, (input.homeUrl ?? '').replace(/^https?:\/\//, '').replace(/\/.*$/, ''));
  const lang = (/<html[^>]*\blang="([a-z]{2})/i.exec(home)?.[1] ?? input.fields?.['language'] ?? 'en').toLowerCase();
  const product = lang === 'en' ? products.map(p => shortTitle(p.title, company)).find(Boolean) ?? '' : '';
  const item = itemNoun(products, input.fields);

  const gaps: string[] = [];
  if (!facts.video) gaps.push(`there's no video on your product pages`);
  if (!facts.instagram && !facts.tiktok) gaps.push(`I couldn't find an Instagram or TikTok linked anywhere on the site`);
  else if (!facts.tiktok) gaps.push(`there's no TikTok linked, which is where most people find ${item === 'products' ? 'products like yours' : item} now`);
  if (!facts.reviews) gaps.push(`there are no customer reviews showing yet`);
  if (products.length > 0 && products.length < 6) gaps.push(`only a few products are live so far`);
  if (!facts.blog) gaps.push(`there's no blog pulling in Google traffic`);

  const opener = product
    ? pick([`I spent a few minutes on ${company} and looked at your ${product}.`, `I was going through ${company} earlier, mainly the ${product}.`, `I checked out ${company} today, especially your ${product}.`], seed)
    : pick([`I spent a few minutes going through ${company}.`, `I was looking through ${company} earlier today.`], seed);
  const good = pick(['The store looks clean', 'The product photos look good', 'Nice setup overall'], seed + 'g');
  const thing = product ? `the ${product}` : `your ${item}`;

  // Trust first: shoppers check a brand's social media before they buy from a store they don't know.
  const social = [facts.instagram && 'Instagram', facts.tiktok && 'TikTok', facts.facebook && 'Facebook', facts.youtube && 'YouTube'].filter(Boolean) as string[];
  let trust = '';
  if (social.length === 0) {
    trust = `${opener} ${good}, but I couldn't find ${company} on Instagram, TikTok or Facebook anywhere on the site.\n\nThat matters more than it looks. Before buying from a store they don't know, most shoppers look the brand up on social media first. When they can't find it, they start to doubt it, and people don't buy from a place they don't trust.`;
  } else if (!facts.tiktok) {
    trust = `${opener} ${good}. I can see you're on ${social.join(' and ')}, but there's no TikTok linked, and that's where most shoppers discover brands like yours now.\n\nShoppers judge a brand by how active and trusted it looks online before they buy, and people don't buy from a place they don't trust.`;
  } else if (!facts.reviews) {
    trust = `${opener} ${good}, but there are no customer reviews showing yet.\n\nWithout reviews, a new visitor has no proof that anyone else has bought and loved ${thing}, and people don't buy from a place they don't trust.`;
  }
  // One more real gap that hurts trust, if there is one.
  const extra = !trust ? ''
    : !facts.reviews && !trust.includes('reviews') ? `On top of that, there are no customer reviews showing yet, so visitors have no proof from other buyers.`
    : !facts.video ? `And with no video on your product pages, visitors can't really see ${thing} before they decide.`
    : '';
  const top = gaps.slice(0, 2);
  const line = trust
    ? (extra ? `${trust}\n\n${extra}` : trust)
    : top.length === 0
      ? `${opener} ${good}, and I had a couple of ideas to get more buyers to your ${item}.`
      : `${opener} ${good}, but ${top.length === 2 ? `${top[0]}, and ${top[1]}` : top[0]}.`;
  return { skip: '', store: company, product, item, gaps, line, facts };
}

/** Normal message for a store we could not read (site blocked us, timed out, or the scan failed): no store-specific claims. */
export function genericLine(company: string, host = '') {
  const store = company.trim() || host ? storeName(company, host) : 'your store';
  return `I came across ${store} and had a look at what you're building.\n\nOne thing I keep seeing with online stores is how much buyers rely on trust before they buy. Most shoppers look a brand up on social media and check its reviews first, and people don't buy from a place they don't trust.`;
}

