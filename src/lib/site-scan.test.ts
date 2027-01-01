import { describe, it, expect } from 'vitest';
import { analyzeStore, shortTitle, itemNoun, storeName, representativeTitles } from './site-scan';

const products = [{ title: '2026 New Women\'s Sterling Silver Moonstone Ring Adjustable Gift', handle: 'moon-ring', product_type: 'Ring' }, { title: 'Pearl Necklace', handle: 'pearl', product_type: 'Ring' }];

describe('site scan', () => {
  it('shortens noisy product titles', () => {
    expect(shortTitle(products[0]!.title)).toBe('Sterling Silver Moonstone Ring');
    expect(shortTitle('Prioritize processing')).toBe('');
    expect(shortTitle('Time Deal')).toBe('');
    expect(shortTitle('Round Open-Toe Summer Sandals for Beach')).toBe('Round Open Toe Summer Sandals');
    expect(shortTitle('50% Off Peach Serum')).toBe('');
    expect(shortTitle('LOVILDS Rosemary & Rice Water Shampoo')).toBe('Rosemary & Rice Water Shampoo');
    expect(shortTitle('【Hot Sale】 Pet Bed - Large')).toBe('Pet Bed');
  });
  it('finds what they sell', () => {
    expect(itemNoun(products)).toBe('rings');
    // the lead file's category is never trusted over the store's own products
    expect(itemNoun([], { maincategories: '["Apparel & Accessories","Apparel & Accessories / Jewelry"]' })).toBe('products');
  });
  it('names the trust gaps and the pain (version B)', () => {
    const r = analyzeStore({ company: 'Lunavo', homeHtml: '<html lang="en">', products, productHtml: '<img>' });
    expect(r.variant).toBe('B');
    expect(r.line).toContain('I came across Lunavo');
    expect(r.line).toContain('no product videos, no reviews showing and no Instagram or TikTok to look you up on');
    expect(r.line).toContain("2027 growth plan for Lunavo's first 30 days");
  });
  it('leads with ads only when the store is in the Ad Library (version A)', () => {
    const r = analyzeStore({ company: 'Evertavelo', homeHtml: '<a href="https://instagram.com/evertavelo">ig</a>', products, productHtml: '<img>', fields: { source: 'Meta Ad Library 19 Dec' } });
    expect(r.variant).toBe('A');
    expect(r.line).toContain("noticed you're running ads");
    expect(r.line).toContain('no TikTok');
    expect(analyzeStore({ company: 'E', homeHtml: '<p>', products }).line).not.toContain('running ads');
  });
  it('leads with design when the homepage looks unfinished (version C)', () => {
    const html = '<div id="shopify-section-template--1__main"></div><h2>Talk about your brand</h2>';
    const r = analyzeStore({ company: 'Bloomora', homeHtml: html, products, productHtml: '<video>' });
    expect(r.variant).toBe('C');
    expect(r.line).toContain("placeholder text");
    expect(r.line).toContain('fresh look for your homepage');
    const ok = '<div id="shopify-section-template--1__image_banner" class="image-banner"></div><div id="shopify-section-template--1__a"></div><div id="shopify-section-template--1__b"></div>';
    expect(analyzeStore({ company: 'B', homeHtml: ok, products }).variant).toBe('B');
  });

  it('never uses junk category names or default store names', () => {
    expect(itemNoun([{ title: 'x', handle: 'x', product_type: 'Hot Sales' }])).toBe('products');
    expect(itemNoun([{ title: 'Gold Automatic Watch', handle: 'x', product_type: 'Automatic Watch' }])).toBe('automatic watches');
    expect(storeName('我的商店', 'www.orceris.com')).toBe('Orceris');
    expect(storeName('My Store', 'rumbelora.com')).toBe('Rumbelora');
    expect(storeName('oqvex')).toBe('Oqvex');
    expect(storeName('zanqerulo™')).toBe('Zanqerulo');
    expect(itemNoun([{ title: 'Electric Pet Grooming Kit', handle: 'x', product_type: 'Pet Grooming' }])).toBe('pet grooming products');
    expect(shortTitle('Превърнете всяка стая в коледна')).toBe('');
    expect(analyzeStore({ company: 'Belagus', homeHtml: '<html lang="it">', products: [{ title: 'Offerta di Natale Speciale', handle: 'o' }] }).line).not.toContain('Offerta');
  });
  it('skips stores we cannot help', () => {
    expect(analyzeStore({ company: 'x', homeHtml: null, products: null }).skip).toBe('site down');
    expect(analyzeStore({ company: 'x', homeHtml: '<body class="template-password">', products: null }).skip).toBe('store locked');
    expect(analyzeStore({ company: 'x', homeHtml: '<html>', products: [] }).skip).toBe('no products');
  });
});

describe('normal message', () => {
  it('reads well with or without a store name', async () => {
    const { genericLine } = await import('./site-scan');
    expect(genericLine('', '')).toContain('I came across your store');
    expect(genericLine('', '')).toContain("your store's first 30 days");
    expect(genericLine('x', '', true)).toContain('running ads');
    expect(genericLine('lunavo', '')).toContain('I came across Lunavo');
    expect(genericLine('', 'www.orceris.com')).toContain('I came across Orceris');
  });
});

describe('personalization only says what the store itself shows', () => {
  const P = (title: string, product_type = '', handle = title.toLowerCase().replace(/[^a-z]+/g, '-')) => ({ title, handle, product_type });
  it('one odd product never names the whole store', () => {
    const merch = [P('J CLASSIC HOODIE', ''), P('J CLASSIC HOODIE 2', ''), P('J Classic Cap', ''), P('J Tee', ''), P('Poster', ''), P('Sticker', ''), P('[Unit] License', 'software')];
    expect(itemNoun(merch)).toBe('products');
    const home = [P('Napkins set of 4', ''), P('Makeup Bag', 'cosmetics'), P('Art Print', ''), P('Sunset Art Print', ''), P('Linen Tablecloth', '')];
    expect(itemNoun(home)).toBe('products');
  });
  it('a mixed catalogue names no single product', () => {
    const coffeeAndMerch = [...['Alpha','Beta','Gamma','Delta','Omega'].map(n => P(`${n} Roast`, 'coffee')), ...['Red','Green','Plain','Tall','Short','Wide'].map(n => P(`${n} Mug Style`, 'merchandise')), P('Scented soy candle', '')];
    expect(itemNoun(coffeeAndMerch)).toBe('products');
    expect(representativeTitles(coffeeAndMerch, 'Hart', '<html>', 1)).toEqual([]);
  });
  it('names the main line when at least half the store is one thing', () => {
    const dresses = ['Keyla','Benny','Nicolette','Charlita','Mara','Lena','Sofia','Tessa'].map(n => P(`${n} Maxi Dress - Strapless in Ivory`, ''));
    expect(itemNoun(dresses)).toBe('dresses');
    expect(representativeTitles(dresses, 'Pafolis', '<html>', 1)[0]).toMatch(/Maxi Dress$/);
  });
  it('prefers the product the owner shows on the homepage', () => {
    const list = [P('Travel Mug', 'mug', 'travel-mug'), P('House Blend Coffee', 'coffee', 'house-blend'), P('Dark Roast Coffee', 'coffee', 'dark-roast')];
    expect(representativeTitles(list, 'Hart', '<a href="/products/dark-roast">x</a>', 1)).toEqual(['Dark Roast Coffee']);
  });
  it('never cuts a long title in the middle or names a fragment', () => {
    expect(shortTitle('Ringless Ombre Teal Striped Shower Curtain Waterproof Fabric Bathroom Decor')).toBe('');
    expect(shortTitle('500 mL pack')).toBe('');
    expect(shortTitle('Vintage Nightstand with Hidden Charging Station, 3 Large Drawers')).toBe('Vintage Nightstand with Hidden Charging Station');
  });
  it('uncountable and generic words never become "your softwares / maintenances / merchandises"', () => {
    expect(itemNoun([P('Alpha One', 'software'), P('Beta Two', 'software')])).toBe('products');
    expect(itemNoun([P('A', 'maintenance & repair')])).toBe('products');
    expect(itemNoun([P('Glass A', 'glass'), P('Glass B', 'glass')])).toBe('glasses');
  });
  it('add-ons are never mentioned', () => {
    expect(representativeTitles([P('One-time Donation', ''), P('Shipping Protection', ''), P('Sacred Guide', '')], 'Shred', '<html>', 3)).toEqual(['Sacred Guide']);
  });
  it('a homepage product outside the store\'s main line is never named', () => {
    const jerseys = [...['Wild','Jets','Stars','Blues','Kings','Flames'].map(n => P(`${n} Reebok Jersey`, 'jersey')), P('Adjustable Spine Posture Corrector', '', 'posture')];
    expect(itemNoun(jerseys)).toBe('jerseys');
    expect(representativeTitles(jerseys, 'Mrmllr', '<a href="/products/posture">x</a>', 1)[0]).toMatch(/Jersey$/);
  });
  it('audience, room and adjective words never become the item', () => {
    const lamps = ['Round Table', 'Side Table', 'Coffee Table', 'Hall Table'].map(n => P(`${n} for Living Room`));
    expect(itemNoun(lamps)).toBe('tables');
    const shoes = Array.from({ length: 6 }, (_, i) => P(`Nike Air Max ${['Alpha','Beta','Gamma','Delta','Omega','Sigma'][i]} Authentic`));
    expect(itemNoun(shoes)).toBe('products');
  });
  it('payment add-ons are never named, and a foreign-language store gets no category word', () => {
    expect(representativeTitles([P('Pay the balance', '')], 'X', '<html>', 1)).toEqual([]);
    expect(analyzeStore({ company: 'Bijou', homeHtml: '<html lang="fr">', products: [P('Collier or', 'bijoux'), P('Bague argent', 'bijoux')] }).item).toBe('products');
  });
  it('a stale or foreign product type never names the store', () => {
    const stale = ["Men's Heated Puffer Jacket", 'Mini Garment Steamer', 'Spine Posture Corrector', 'Gua Sha Massager'].map(n => P(n, 'jersey'));
    expect(itemNoun(stale)).toBe('products');
    const fr = [P('Joyeux anniversaire \u2013 Bracelet', 'bijoux'), P('Redresse Ta Couronne - Collier', 'bijoux'), P('\u00c0 ma belle-fille \u2013 Carnet', 'bijoux')];
    expect(itemNoun(fr)).toBe('products');
    expect(representativeTitles(fr, 'Savage', '<html>', 1)).toEqual([]);
    expect(itemNoun([P('Door Viewer', 'door & gate hardware'), P('Door Handleset', 'door & gate hardware')])).toBe('products');
  });
  it('unit fragments are never a product name', () => {
    expect(shortTitle('GLAS 330 mL 24 pack', 'Drinkglas')).toBe('');
    expect(shortTitle('oz Tumbler Set')).toBe('');
  });
});
