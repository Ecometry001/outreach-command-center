import { describe, expect, it } from 'vitest';
import { candidatesFrom, matcher, ownWords, sellsNiche, shuffle, NICHES } from './leads';
const row = (url: string, redirect?: string) => `com,x) 2026 ${JSON.stringify({ url, status: redirect ? '301' : '200', ...(redirect ? { redirect } : {}) })}`;
describe('find leads', () => {
  it('matches whole words, not parts of other words', () => {
    const pets = matcher(NICHES.find(n => n.id === 'pets')!.words);
    expect(pets('/products/cat-toy')).toBe(true); expect(pets('Cats bed')).toBe(true);
    expect(pets('/collections/category')).toBe(false); expect(pets('location')).toBe(false); expect(pets('carpet petite')).toBe(false);
  });
  it('reads typed products', () => {
    expect(ownWords('Dog collars, Leashes; dress')).toEqual(['dog collar', 'leash', 'dress']);
    expect(matcher(ownWords('dog collars'))('/products/red-dog-collar')).toBe(true);
    expect(ownWords(' , a')).toEqual([]);
  });
  it('keeps only stores with their own address that fit', () => {
    const text = [
      row('https://a.myshopify.com/products/gold-earrings', 'https://www.a-gold.com/products/gold-earrings'),
      row('https://b.myshopify.com/products/earrings'),
      row('https://c.myshopify.com/products/mug', 'https://mugs.com/products/mug'),
      row('https://d.myshopify.com/robots.txt', 'https://d.com/robots.txt'), row('https://d.myshopify.com/products/necklace'),
      row('https://e.myshopify.com/products/%E0%A4%A', 'https://e.com/'), row('https://f.myshopify.com/earrings', '/password'), 'junk {',
    ].join('\n');
    expect(candidatesFrom(text, ['earring', 'necklace']).map(c => c.site)).toEqual(['a-gold.com', 'd.com']);
    expect(candidatesFrom(text, []).map(c => c.site)).toContain('mugs.com');
  });
  it('checks what the store really sells', () => {
    expect(sellsNiche(['Gold earring', 'Mug', 'Hat', 'Pen', 'Cup'], 'gifts', ['earring'])).toBe(false);
    expect(sellsNiche(['Gold earring', 'Silver earring', 'Hat'], '', ['earring'])).toBe(true);
    expect(sellsNiche([], 'earrings', ['earring'])).toBe(false);
    const jewelry = NICHES.find(n => n.id === 'jewelry')!.words;
    expect(sellsNiche(['Jewelry cleaner', 'Glass spray', 'Floor soap', 'Wipes'], 'Clean Care', jewelry)).toBe(false);
    expect(sellsNiche(['Opal pendant', 'Gift card', 'Box', 'Card'], 'Purposeful Pendants', jewelry)).toBe(true);
    expect(matcher(jewelry)('Spring string bag')).toBe(false); expect(matcher(jewelry)('Gold rings')).toBe(true);
  });
  it('shuffles without losing any', () => expect(shuffle(187).sort((a, b) => a - b)).toEqual(Array.from({ length: 187 }, (_, i) => i)));
});
