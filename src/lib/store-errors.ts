/** Real, checkable problems on a store's own pages, written for the owner. Only facts we can see in their HTML or product list. */
type P = { title?: string; body_html?: string | null; images?: unknown[]; variants?: { available?: boolean }[] };
export type StoreError = { key: string; text: string };

const PLACE = /(example product|lorem ipsum|your content here|image with text|talk about your brand|add a description|share information about your brand|use this text to|sample product|this is a sample|write something about)/i;
const REVIEWS = /judge\.me|judgeme|loox|yotpo|okendo|stamped\.io|reviews\.io|trustpilot|ali-?reviews|rivyo|kudobuzz|opinew|product-reviews|spr-badge|growave|vitals/i;

const plain = (html: string) => html.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ');
const cut = (s: string, n = 50) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

export function storeErrors(home: string | null, products: P[] | null): StoreError[] {
  if (!home) return [];
  const out: StoreError[] = [];
  const add = (key: string, text: string) => out.push({ key, text });
  const text = plain(home);
  if (/password-page|opening soon|store is opening|enter store using password/i.test(home)) add('closed', 'Your store shows a password / "opening soon" page, so visitors can\'t shop at all.');
  const m = PLACE.exec(text);
  if (m) add('placeholder', `Your homepage still shows template text ("${m[0]}"). Visitors read this as an unfinished store and don't trust it enough to pay.`);
  const ps = products ?? [];
  if (ps.length) {
    const ph = ps.find(p => PLACE.test(p.title ?? ''));
    if (ph) add('placeholder_product', `A product is still called "${cut(ph.title ?? '')}", a template placeholder that makes the store look unfinished.`);
    const nodesc = ps.filter(p => (p.body_html ?? '').replace(/<[^>]+>|\s/g, '').length < 40);
    if (nodesc.length >= Math.max(1, Math.floor(ps.length / 3))) add('no_desc', `${nodesc.length} of your ${ps.length} products have little or no description (for example "${cut(nodesc[0]?.title ?? '')}"). Shoppers can't tell exactly what they're buying, so they leave.`);
    const noimg = ps.filter(p => !(p.images ?? []).length);
    if (noimg.length) add('no_img', `${noimg.length} product(s) have no photo (for example "${cut(noimg[0]?.title ?? '')}"). A product without a photo almost never sells.`);
    const one = ps.filter(p => (p.images ?? []).length === 1);
    if (one.length >= Math.max(2, Math.floor(ps.length / 2))) add('one_photo', `${one.length} of your ${ps.length} products have only one photo (for example "${cut(one[0]?.title ?? '')}"). Shoppers want to see a product from several angles before they pay.`);
    const oos = ps.filter(p => (p.variants ?? []).length && !(p.variants ?? []).some(v => v.available !== false));
    if (oos.length >= Math.max(2, Math.floor(ps.length / 2))) add('sold_out', `${oos.length} of your ${ps.length} products show as sold out, so most visitors find nothing they can buy.`);
    if (ps.length <= 3) add('few', `Only ${ps.length} product(s) are live, so the store looks empty to new visitors.`);
  }
  if (!REVIEWS.test(home)) add('no_reviews', 'There are no customer reviews anywhere on your store. Most shoppers won\'t buy from a brand they don\'t know without seeing what other buyers say.');
  if (!/guarantee|money.back|secure checkout|free returns|easy returns|30.day|satisf/i.test(text)) add('no_trust', 'Your homepage shows no guarantee, return promise or secure-checkout message, so first-time buyers have nothing that makes paying feel safe.');
  if (!/facebook\.com\/|instagram\.com\/|tiktok\.com\/@|pinterest\.com\/|youtube\.com\//i.test(home)) add('no_social', 'There are no links to any social media pages on your store. New visitors look you up to check you\'re a real brand, and find nothing.');
  else { const dead = /href="https?:\/\/(?:www\.)?(facebook|instagram|tiktok|twitter|youtube|pinterest)\.com\/?"/i.exec(home); if (dead) add('dead_social', `Your ${dead[1]} icon links to ${dead[1]}'s empty home page instead of your own profile, so visitors who click to check you out find nothing.`); }
  if (!/\/policies\/(refund|shipping)|\/pages\/(refund|return|shipping)/i.test(home)) add('no_policy', 'Your store doesn\'t link to a refund or shipping policy anywhere on the homepage. Careful buyers look for these before paying, and leave when they can\'t find them.');
  if (!/\/pages\/(about|our-story|story|who-we-are)/i.test(home)) add('no_about', 'Your store has no "About us" page linked. People want to know who is behind a brand before trusting it with their money.');
  if (!/<meta\s+name="description"\s+content="[^"]{20,}/i.test(home)) add('no_meta', 'Your homepage has no search description, so Google shows random text for your store, and fewer people click through.');
  return out;
}
