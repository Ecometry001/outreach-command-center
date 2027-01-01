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
  /** A = running ads, B = trust gaps, C = weak design (leads with a fresh homepage). */
  variant: 'A' | 'B' | 'C' | '';
  design: string[]; // what looks unfinished on the homepage
  facts: { products: number; video: boolean; instagram: boolean; tiktok: boolean; facebook: boolean; youtube: boolean; reviews: boolean; whatsapp: boolean; blog: boolean; ads: boolean };
};

const has = (html: string, re: RegExp) => re.test(html);
const hash = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const pick = <T,>(list: T[], seed: string) => list[hash(seed) % list.length]!;

const NOISE = /\b(20\d\d|new|hot|sale|christmas|xmas|black friday|exclusive|price|deal|deals|offer|time limited|gift ideas?|best ?seller|free shipping|limited|upgraded?|premium|high quality|fashion|trendy|women'?s|men'?s|for (women|men|girls|boys)|unisex|1pc|1 pcs|pcs|set of \d+)\b/gi;

const ADDON = /shipping|protection|insurance|processing|priorit|gift ?card|\btip\b|warranty|route|deposit|custom (order|link)|test product|sample|e-?gift|donation|\bpay(ment)?\b|balance due|remaining balance/i;
const UNIT = /^(ml|l|oz|fl|lb|lbs|kg|g|mg|cm|mm|ft|in|pack|packs|count|ct|liter|litre|pcs|pc)$/i;
const CONNECT = /^(no|non|with|for|and|the|of|in|to|a|an|&|or|by|on)$/i;
const TRAIL = /^(gift|gifts|adjustable|size|sizes|color|colors|colour|colours)$/i;

/** "2026 New Women's Sterling Silver Moonstone Ring Adjustable Gift" → "Sterling Silver Moonstone Ring".
 *  A name is only returned when it is whole: a long keyword-stuffed title is skipped, never cut in the middle. */
export function shortTitle(title: string, company = '') {
  if (ADDON.test(title) || /\d+\s*%|\boff\b/i.test(title)) return '';
  const clean = title.replace(/[\[(【].*?[\])】]/g, ' ').replace(/\s[-–—|:/]\s.*$|[|,–—:/].*$/, ' ').replace(/-/g, ' ').replace(NOISE, ' ').replace(/[^\p{L}\p{N}&' ]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!clean || /[^\p{Script=Latin}\p{N}&' ]/u.test(clean)) return '';
  const all = clean.split(' ').filter(Boolean);
  let words = all.filter(w => !/\d/.test(w));
  if (words.length < all.length && words.length < 3) return ''; // a number was part of the name ("500 mL pack"): what is left is not a name
  const brand = company.toLowerCase().replace(/[^a-z0-9]/g, '');
  while (words.length > 2 && (words[0]!.toLowerCase() === brand || (/^[A-Z]{3,}$/.test(words[0]!) && words[1] !== '&'))) words = words.slice(1);
  if (words.length > 6) { // "Round Open-Toe Summer Sandals for Beach": cut only where the name naturally ends, never mid-phrase
    const at = words.findIndex((w, i) => i >= 2 && /^(for|with|in|by|featuring|compatible)$/i.test(w));
    if (at < 0) return '';
    words = words.slice(0, at);
    if (words.length > 6) return '';
  }
  if (words.length < all.length && words.length < 3) return ''; // same check again once a leading brand is dropped ("GLAS 330 mL 24 pack")
  if (words.every(w => UNIT.test(w)) || UNIT.test(words[0] ?? '')) return '';
  const out = [...words];
  while (out.length > 1 && (CONNECT.test(out.at(-1)!) || TRAIL.test(out.at(-1)!))) out.pop();
  while (out.length > 1 && CONNECT.test(out[0]!)) out.shift();
  const result = out.join(' ');
  const real = out.filter(w => /^\p{L}{2,}$/u.test(w.replace(/['&]/g, '')));
  return real.length >= 2 && result.length >= 6 ? result : '';
}

const NOT_A_NOUN = /^(hot|sale|sales|main|mains|new|default|all|other|others|health|kitchen|home|beauty|gift|gifts|product|products|best|top|trending|congruent|shop|store|collection|general|misc|miscellaneous|featured|clearance|deal|deals|uncategorized|simple|physical|digital|download|downloads|variant|item|items|goods|accessory|daily|life|lifestyle|household|outdoor|electronic|electronics|merchandise|merch|software|maintenance|repair|service|services|sublimation|living|custom|personalized|stuff|things|paper)$/i;
const plural = (w: string) => /(wear|jewelry|jewellery|clothing|apparel|furniture|equipment|decor|care|bedding|lighting|skincare|footwear|luggage|hair|merchandise|software|stationery|coffee)$/.test(w) ? w : /[a-z]{4,}ing$/.test(w) && !/(ring|wing|string|sling)$/.test(w) ? `${w} products` : /ss$/.test(w) ? `${w}es` : /s$/.test(w) ? w : /(x|ch|sh)$/.test(w) ? `${w}es` : /[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`;
const nounPlural = (cat: string) => { const words = cat.split(' '); return [...words.slice(0, -1), plural(words.at(-1)!)].join(' '); };

/** A product type names the store's goods only when it covers a real share of what they sell. A compound category ("door & gate hardware") never does. */
const okType = (t: string) => { if (/[&,/]/.test(t)) return ''; const w = t.trim().toLowerCase(); const parts = w.split(/\s+/); return parts.length <= 2 && parts.every(p => /^[a-z]{3,}$/.test(p) && !NOT_A_NOUN.test(p)) ? w : ''; };
const NOT_HEAD = /^(set|sets|pack|packs|pair|kit|kits|bundle|black|white|red|blue|green|pink|grey|gray|brown|beige|large|small|medium|mini|size|color|colour|edition|collection|style|version|with|for|and|the|only|plus|pro|max|ultra|authentic|original|classic|essential|basic|vintage|deluxe|special|standard|regular|slim|light|lite|pure|natural|organic|universal|portable|adjustable|room|rooms|bedroom|bathroom|office|garden|yard|home|house|indoor|outdoor|travel|gifts?|lovers?|fans?|kids|adults|women|men|girls|boys|baby|dogs|cats|pets|puppy|puppies|kitten|car|cars)$/i;
const headNoun = (title: string) => {
  const t = title.replace(/[\[(【].*?[\])】]/g, ' ').replace(/\s[-–—|:/]\s.*$|[|,–—:/].*$/, ' ').replace(NOISE, ' ').replace(/[^\p{L}' ]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  const cut = t.findIndex((x, i) => i >= 1 && /^(for|with|in|by|on|featuring|compatible|and)$/i.test(x));
  const w = ((cut > 0 ? t.slice(0, cut) : t).at(-1) ?? '').toLowerCase().replace(/'s$/, '');
  return /^[a-z]{3,}$/.test(w) && !NOT_HEAD.test(w) && !NOT_A_NOUN.test(w) && !/(ive|ous|ful|less)$/.test(w) ? w : '';
};
const stem = (w: string) => w.replace(/ies$/, 'y').replace(/ie$/, 'y').replace(/(ss|x|ch|sh)es$/, '$1').replace(/([^s])s$/, '$1');
/** A product type only counts when the product names themselves say it: a stale type left over from an old catalogue never passes. */
const mentions = (title: string, type: string) => { const w = stem(type.split(' ').at(-1)!); return title.toLowerCase().split(/[^a-z]+/).some(x => x && stem(x) === w); };
const FOREIGN = /\b(de|du|des|la|le|les|un|une|et|ta|ton|mon|ma|mes|pour|avec|el|los|las|del|con|para|por|und|der|die|das|mit|f\u00fcr|il|di|della|per|uma|os|em|joyeux|bijoux)\b|[\u00e0\u00e2\u00e7\u00e9\u00e8\u00ea\u00eb\u00ee\u00ef\u00f4\u00fb\u00f9\u00fc\u00ff\u00f1\u00e1\u00ed\u00f3\u00fa\u00e4\u00f6\u00df]/i;
/** A catalogue in another language (French, Spanish, German…) gets no product name and no category word in an English email. */
export const looksForeign = (products: ScanProduct[]) => products.length > 0 && products.filter(p => FOREIGN.test(p.title)).length * 10 >= products.length * 3;
const top = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];

/** What the store mostly sells, read only from its own product list: the product type, or the word most product names end in.
 *  It must cover at least half of the catalogue, otherwise the honest answer is "products". */
export function dominantGoods(products: ScanProduct[]): { noun: string; type: string; head: string } {
  const total = products.length;
  if (!total || looksForeign(products)) return { noun: 'products', type: '', head: '' };
  const types = new Map<string, number>();
  for (const p of products) { const t = okType(p.product_type ?? ''); if (t && mentions(p.title, t)) types.set(t, (types.get(t) ?? 0) + 1); }
  const [type, tn] = top(types);
  if (type && tn * 2 >= total) return { noun: nounPlural(type), type, head: '' };
  const heads = new Map<string, number>(); const shown = new Map<string, string>();
  for (const p of products) { const h = headNoun(p.title); if (h) { const k = stem(h); heads.set(k, (heads.get(k) ?? 0) + 1); if (!shown.has(k)) shown.set(k, h); } }
  const [hk, hn] = top(heads);
  if (hk && hn >= 2 && hn * 2 >= total) return { noun: nounPlural(shown.get(hk)!), type: '', head: hk };
  return { noun: 'products', type: '', head: '' };
}

/** A plural, lower-case noun for what they sell: "rings", "pet beds", or "products" when the store has no clear main line. */
export function itemNoun(products: ScanProduct[], _fields: Record<string, string> = {}) {
  return dominantGoods(products).noun;
}

/** Up to n whole product names to mention, most representative first: what the owner shows on the homepage, then the store's main line.
 *  A mixed catalogue names nothing (better no product than a wrong one); a tiny catalogue names what it has. */
export function representativeTitles(products: ScanProduct[], company: string, homeHtml: string | null, n = 1): string[] {
  if (looksForeign(products)) return [];
  const okTitle = (p: ScanProduct) => (ADDON.test(p.title) ? '' : shortTitle(p.title, company));
  const g = dominantGoods(products);
  const dominant = !!(g.type || g.head);
  // when the store has a clear main line, only products of that line are ever named (a posture corrector is not a "jersey" store's product)
  const pool = dominant ? products.filter(p => (g.type && okType(p.product_type ?? '') === g.type && mentions(p.title, g.type)) || (g.head && headNoun(p.title) && stem(headNoun(p.title)) === g.head)) : products;
  const byHandle = new Map(pool.map(p => [p.handle, p]));
  const picked: string[] = []; const push = (p: ScanProduct | undefined) => { const t = p ? okTitle(p) : ''; if (t && !picked.includes(t)) picked.push(t); };
  for (const m of (homeHtml ?? '').matchAll(/href="[^"]*\/products\/([a-z0-9][a-z0-9-]*)/gi)) { push(byHandle.get(m[1]!.toLowerCase())); if (picked.length >= n) return picked; }
  if (dominant) for (const p of pool) { push(p); if (picked.length >= n) return picked; }
  if (products.length <= 3) for (const p of pool) { push(p); if (picked.length >= n) return picked; }
  return picked;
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
    // Only claim ads when we saw them ourselves (store found in the Meta Ad Library).
    ads: /ad library/i.test(input.fields?.['source'] ?? '') || input.fields?.['running_ads'] === 'yes',
  };
  const base = { store: storeName(input.company, (input.homeUrl ?? '').replace(/^https?:\/\//, '').replace(/\/.*$/, '')), product: '', item: 'products', gaps: [] as string[], line: '', variant: '' as const, design: [] as string[], facts };
  if (input.homeHtml === null) return { ...base, skip: 'site down' };
  if (/\/password\b/.test(input.homeUrl ?? '') || has(home, /template-password|password-page|id="password"[^>]*storefront|Opening soon|enter using password/i)) return { ...base, skip: 'store locked' };
  if (input.products !== null && products.length === 0) return { ...base, skip: 'no products' };

  const seed = input.company + (products[0]?.handle ?? '');
  const company = storeName(input.company, (input.homeUrl ?? '').replace(/^https?:\/\//, '').replace(/\/.*$/, ''));
  const lang = (/<html[^>]*\blang="([a-z]{2})/i.exec(home)?.[1] ?? input.fields?.['language'] ?? 'en').toLowerCase();
  const product = lang === 'en' ? representativeTitles(products, company, input.homeHtml, 1)[0] ?? '' : '';
  const item = lang === 'en' ? itemNoun(products, input.fields) : 'products';

  const gaps: string[] = [];
  if (!facts.video) gaps.push(`there's no video on your product pages`);
  if (!facts.instagram && !facts.tiktok) gaps.push(`I couldn't find an Instagram or TikTok linked anywhere on the site`);
  else if (!facts.tiktok) gaps.push(`there's no TikTok linked, which is where most people find ${item === 'products' ? 'products like yours' : item} now`);
  if (!facts.reviews) gaps.push(`there are no customer reviews showing yet`);
  if (products.length > 0 && products.length < 6) gaps.push(`only a few products are live so far`);
  if (!facts.blog) gaps.push(`there's no blog pulling in Google traffic`);

  const design = designGaps(home);
  const trustGaps = [
    !facts.video && 'no product videos',
    !facts.reviews && 'no reviews showing',
    !facts.instagram && !facts.tiktok ? 'no Instagram or TikTok to look you up on' : !facts.tiktok ? 'no TikTok, where most shoppers discover brands now' : '',
  ].filter(Boolean) as string[];
  const variant: 'A' | 'B' | 'C' = facts.ads ? 'A' : design.length ? 'C' : 'B';
  const line = writeLine(variant, { store: company, product, item, trust: trustGaps, design });
  return { skip: '', store: company, product, item, gaps, line, variant, design, facts };
}

const list = (xs: string[]) => xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;

/** What looks unfinished on a homepage: theme placeholder text, no banner at the top, or only a bare product grid. */
export function designGaps(home: string) {
  const out: string[] = [];
  if (!home) return out;
  if (/Talk about your brand|Image with text|Pair text with an image|Use this text to|Add a tagline|Share information about your brand|Tell your brand'?s story|Your content goes here|Collection title|Example product title|Lorem ipsum/i.test(home)) out.push(`some of the homepage still shows the theme's placeholder text`);
  const sections = (home.match(/id="shopify-section-template[^"]*"/g) ?? []).length;
  const banner = /image-banner|slideshow|hero|banner__media|video-section|section-video|full-width-image|image_banner|imagebanner/i.test(home);
  if (sections > 0 && !banner) out.push(`there's no banner at the top telling visitors who you are`);
  if (sections > 0 && sections <= 2) out.push(`the homepage is only a simple product grid`);
  return out;
}

const NEW_YEAR = `I'm sure you don't want to step into a new year still wondering`;

/** The personal middle of the first email: what we saw, the pain behind it, and the 2027 plan we prepared. */
export function writeLine(variant: 'A' | 'B' | 'C', v: { store: string; product: string; item: string; trust: string[]; design: string[] }) {
  const { store, product, item } = v;
  const missing = v.trust.length ? list(v.trust) : '';
  if (variant === 'A') return [
    `I came across ${store} and noticed you're running ads. That tells me you're serious about growing, and also that you've probably been watching the numbers closely.`,
    `I've seen this pattern with a lot of stores. The ads bring people in, but the store doesn't give them a reason to trust it yet${missing ? `: ${missing}` : ''}. So they browse, hesitate and leave. The clicks keep costing money, the sales don't match, and it's easy to start doubting the ads, the products, or yourself.`,
    `Most of the time, the problem isn't the product. It's what happens after the click.`,
    `${NEW_YEAR} why the results aren't coming. So I've already prepared a 2027 growth plan for ${store}'s first 30 days, built around your ${item} and focused on turning the traffic you already pay for into buyers.`,
  ].join('\n\n');
  if (variant === 'C') return [
    `I came across ${store} and took a proper look around${product ? `, especially your ${product}` : ''}. Your products deserve a store that looks as good as they are, and right now the homepage isn't doing them justice: ${v.design.slice(0, 2).join(', and ')}.${v.trust.length ? ` On top of that, I found ${list(v.trust.slice(0, 2))}.` : ''}`,
    `I've seen this with many store owners. First impressions happen in seconds. When a homepage doesn't look established, visitors don't trust it enough to buy, even when they like the product. So they leave quietly, and you're left wondering why the sales aren't coming.`,
    `${NEW_YEAR} how to finally see results. So I've already prepared a 2027 growth plan for ${store}'s first 30 days, built around your ${item}, including a fresh look for your homepage, to help you start turning visitors into buyers.`,
  ].join('\n\n');
  return [
    `I came across ${store} and took a proper look around${product ? `, especially your ${product}` : ''}. It's clear you've put real work into your ${item}.`,
    `I've seen this with many store owners. You build something good, the store goes live, and then the sales don't come the way you expected. Usually it isn't the product. New visitors simply can't find a reason to trust the brand yet${missing ? `: ${missing}` : ''}. So they leave, quietly, and you're left guessing what went wrong.`,
    `${NEW_YEAR} how to finally see results. So I've already prepared a 2027 growth plan for ${store}'s first 30 days, built around your ${item}, to help you build that trust and start turning visitors into buyers.`,
  ].join('\n\n');

}

/** Normal message for a store we could not read (site blocked us, timed out, or the scan failed): no store-specific claims. */
export function genericLine(company: string, host = '', ads = false) {
  const store = company.trim() || host ? storeName(company, host) : 'your store';
  if (ads) return writeLine('A', { store, product: '', item: 'products', trust: [], design: [] });
  return [
    `I came across ${store} and had a proper look at what you're building.`,
    `I've seen this with many store owners. You build something good, the store goes live, and then the sales don't come the way you expected. Usually it isn't the product. New visitors need a reason to trust a brand they don't know yet: product videos, reviews, and a social presence they can check. Without them, they leave quietly, and you're left guessing what went wrong.`,
    `${NEW_YEAR} how to finally see results. So I've already prepared a 2027 growth plan for ${store}'s first 30 days, built around your products, to help you build that trust and start turning visitors into buyers.`,
  ].join('\n\n');
}
