/** Pure helpers for "Find leads". No network here (easy to test). */

export const NICHES: { id: string; name: string; words: string[] }[] = [
  { id: 'any', name: 'Any kind of store', words: [] },
  { id: 'jewelry', name: 'Jewelry', words: ['jewel', 'earring', 'necklace', 'bracelet', 'pendant', 'anklet', 'ring', 'bangle', 'choker', 'brooch', 'stud'] },
  { id: 'fashion', name: 'Clothing and fashion', words: ['dress', 'hoodie', 'shirt', 'apparel', 'clothing', 'boutique', 'jacket', 'legging', 'streetwear'] },
  { id: 'beauty', name: 'Skincare and beauty', words: ['skincare', 'serum', 'moisturi', 'makeup', 'lipstick', 'cosmetic', 'beauty', 'lash', 'cleanser'] },
  { id: 'hair', name: 'Hair and wigs', words: ['wig', 'hair', 'shampoo', 'beard'] },
  { id: 'pets', name: 'Pets', words: ['dog', 'cat', 'puppy', 'pet', 'kitten'] },
  { id: 'home', name: 'Home and decor', words: ['decor', 'candle', 'cushion', 'pillow', 'blanket', 'rug', 'vase', 'furniture', 'lamp'] },
  { id: 'baby', name: 'Baby and kids', words: ['baby', 'kids', 'toddler', 'nursery', 'newborn', 'toy'] },
  { id: 'fitness', name: 'Fitness and sports', words: ['gym', 'fitness', 'yoga', 'workout', 'sport', 'dumbbell'] },
  { id: 'health', name: 'Health and wellness', words: ['supplement', 'vitamin', 'wellness', 'herbal', 'collagen', 'protein'] },
  { id: 'food', name: 'Food and drinks', words: ['coffee', 'tea', 'chocolate', 'snack', 'sauce', 'spice', 'honey', 'cookie'] },
  { id: 'art', name: 'Art, prints and crafts', words: ['print', 'poster', 'canvas', 'sticker', 'handmade', 'yarn', 'painting'] },
  { id: 'bags', name: 'Bags and shoes', words: ['handbag', 'backpack', 'tote', 'wallet', 'purse', 'shoe', 'sneaker', 'boot', 'sandal'] },
  { id: 'gadgets', name: 'Gadgets and phone items', words: ['phone', 'charger', 'headphone', 'earbud', 'speaker', 'gadget', 'case'] },
];

export const COUNTRIES: [string, string][] = [['', 'Any country'], ['US', 'United States'], ['GB', 'United Kingdom'], ['CA', 'Canada'], ['AU', 'Australia'], ['NZ', 'New Zealand'], ['IE', 'Ireland'], ['DE', 'Germany'], ['FR', 'France'], ['NL', 'Netherlands'], ['IT', 'Italy'], ['ES', 'Spain'], ['SE', 'Sweden'], ['DK', 'Denmark'], ['AE', 'United Arab Emirates'], ['IN', 'India'], ['SG', 'Singapore'], ['ZA', 'South Africa'], ['NG', 'Nigeria']];

/** "Dog collars, leashes" → ["dog collar", "leash"]: short, lower-case, singular. */
export function ownWords(text: string) {
  const one = (w: string) => w.length > 4 ? w.replace(/(ss|us)$/, '$1\u0000').replace(/(sh|ch|x)es$/, '$1').replace(/s$/, '').replace('\u0000', '') : w;
  return [...new Set(text.toLowerCase().split(/[,;\n]+/).map(p => p.replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).map(one).join(' ')).filter(p => p.length >= 3))].slice(0, 8);
}

/** Matches words at the start of a word, so "cat" finds "cat-toy" and "cats" but never "location" or "category". */
export function matcher(words: string[]) {
  if (!words.length) return () => true;
  const parts = words.map(w => {
    const p = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[^a-z0-9]+');
    return w.length <= 4 ? `${p}(?:s|es)?(?![a-z])` : p;
  });
  const re = new RegExp(`(?<![a-z])(?:${parts.join('|')})`, 'i');
  return (s: string) => re.test(s);
}

export type Candidate = { shop: string; site: string };
const plain = (h: string) => h.toLowerCase().replace(/^www\./, '');

/** Reads one piece of the public web index and returns stores that have their own web address and fit the niche. */
export function candidatesFrom(text: string, words: string[]): Candidate[] {
  const fits = matcher(words);
  const shops = new Map<string, { site: string; fit: boolean }>();
  for (const line of text.split('\n')) {
    const at = line.indexOf('{');
    if (at < 0) continue;
    try {
      const j = JSON.parse(line.slice(at)) as { url: string; redirect?: string };
      const u = new URL(j.url);
      if (!u.hostname.endsWith('.myshopify.com')) continue;
      const shop = u.hostname.toLowerCase();
      const s = shops.get(shop) ?? { site: '', fit: !words.length };
      if (!s.site && j.redirect) {
        const to = new URL(j.redirect, u);
        if (/^https?:$/.test(to.protocol) && !/(^|\.)(myshopify|shopify|shop)\.(com|app)$/.test(to.hostname) && to.hostname.includes('.')) s.site = plain(to.hostname);
      }
      if (!s.fit) s.fit = fits(`${shop.replace('.myshopify.com', '')} ${s.site} ${decodeURIComponent(u.pathname)}`);
      shops.set(shop, s);
    } catch { /* unreadable line */ }
  }
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const [shop, s] of shops) if (s.fit && s.site && !seen.has(s.site)) { seen.add(s.site); out.push({ shop, site: s.site }); }
  return out;
}

/** Is this mainly what the shop sells? Half its products must match, or a quarter when the shop's own name says so too. */
export function sellsNiche(titles: string[], name: string, words: string[]) {
  if (!words.length) return true;
  if (!titles.length) return false;
  const fits = matcher(words);
  return titles.filter(fits).length / titles.length >= (fits(name) ? 0.25 : 0.5);
}

export function shuffle(n: number, random = Math.random) {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; }
  return a;
}
