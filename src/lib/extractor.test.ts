import { describe, it, expect } from 'vitest';
import { findEmails, decodeCfEmail, rankEmails, findSocials, findWhatsApp, contactLinks } from './extractor';

describe('extractor', () => {
  it('finds emails in every common form', () => {
    const html = '<a href="mailto:Hello@Store.com?subject=hi">x</a> <p>sales [at] store [dot] com</p> <script>{"email":"owner@store.com"}</script> <img src="logo@2x.png"> <p>you@example.com</p> <p>support&#64;store.com</p>';
    const got = new Set(findEmails(html).map(f => f.email));
    expect(got.has('hello@store.com')).toBe(true);
    expect(got.has('sales@store.com')).toBe(true);
    expect(got.has('owner@store.com')).toBe(true);
    expect(got.has('support@store.com')).toBe(true);
    expect([...got].some(e => e.includes('example') || e.includes('png'))).toBe(false);
  });
  it('decodes Cloudflare-protected emails', () => {
    // "a@b.co" encoded with key 0x42
    const key = 0x42, plain = 'a@b.co';
    const hex = key.toString(16) + [...plain].map(c => (c.charCodeAt(0) ^ key).toString(16).padStart(2, '0')).join('');
    expect(decodeCfEmail(hex)).toBe(plain);
  });
  it('ranks the store’s own email first and flags no-reply', () => {
    const m = new Map([['x@gmail.com', { value: 'x@gmail.com', pages: ['/'], how: ['page text'] }], ['hello@shop.com', { value: 'hello@shop.com', pages: ['/policies/privacy-policy', '/pages/contact'], how: ['mailto link'] }], ['noreply@shop.com', { value: 'noreply@shop.com', pages: ['/'], how: ['page text'] }]]);
    const r = rankEmails(m, 'www.shop.com');
    expect(r[0]!.email).toBe('hello@shop.com');
    expect(r.find(e => e.email === 'noreply@shop.com')!.noReply).toBe(true);
  });
  it('finds socials, WhatsApp and contact pages', () => {
    const html = '<a href="https://www.instagram.com/shop_x/">i</a><a href="https://wa.me/447882507031">w</a><a href="/pages/contact-us">c</a><a href="/policies/privacy-policy">p</a><a href="/products/a">no</a>';
    expect(findSocials(html)['Instagram']).toContain('shop_x');
    expect(findWhatsApp(html)).toEqual(['+447882507031']);
    expect(contactLinks(html, 'https://shop.com')).toEqual(['https://shop.com/pages/contact-us', 'https://shop.com/policies/privacy-policy']);
  });
});
