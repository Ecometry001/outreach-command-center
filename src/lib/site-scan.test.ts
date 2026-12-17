import { describe, it, expect } from 'vitest';
import { analyzeStore, shortTitle, itemNoun } from './site-scan';

const products = [{ title: '2026 New Women\'s Sterling Silver Moonstone Ring Adjustable Gift', handle: 'moon-ring', product_type: 'Ring' }, { title: 'Pearl Necklace', handle: 'pearl', product_type: 'Ring' }];

describe('site scan', () => {
  it('shortens noisy product titles', () => {
    expect(shortTitle(products[0]!.title)).toBe('Sterling Silver Moonstone Ring');
    expect(shortTitle('【Hot Sale】 Pet Bed - Large')).toBe('Pet Bed');
  });
  it('finds what they sell', () => {
    expect(itemNoun(products)).toBe('rings');
    expect(itemNoun([], { maincategories: '["Apparel & Accessories","Apparel & Accessories / Jewelry"]' })).toBe('jewelry');
  });
  it('writes a line with the two biggest gaps', () => {
    const r = analyzeStore({ company: 'Evertavelo', homeHtml: '<a href="https://instagram.com/evertavelo">ig</a>', products, productHtml: '<img>' });
    expect(r.skip).toBe('');
    expect(r.line).toContain('Evertavelo');
    expect(r.line).toContain('Sterling Silver Moonstone Ring');
    expect(r.line).toContain("there's no video on your product pages");
    expect(r.line).toContain('TikTok');
  });
  it('skips stores we cannot help', () => {
    expect(analyzeStore({ company: 'x', homeHtml: null, products: null }).skip).toBe('site down');
    expect(analyzeStore({ company: 'x', homeHtml: '<body class="template-password">', products: null }).skip).toBe('store locked');
    expect(analyzeStore({ company: 'x', homeHtml: '<html>', products: [] }).skip).toBe('no products');
  });
});
