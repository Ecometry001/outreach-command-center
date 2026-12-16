import { describe, it, expect } from 'vitest';
import { quickCheck, siteState, fromMillionVerifier, PARKED_MX } from './verify-rules';

describe('quickCheck', () => {
  it('passes normal store emails', () => {
    expect(quickCheck('jane@coolshop.com')).toBe(null);
    expect(quickCheck('john.smith88@gmail.com')).toBe(null);
  });
  it('flags role addresses as risky, not invalid', () => expect(quickCheck('info@coolshop.com')).toBe('role'));
  it('catches typos, throwaways and fakes', () => {
    expect(quickCheck('bob@gmial.com')).toBe('typo_domain');
    expect(quickCheck('x@mailinator.com')).toBe('disposable');
    expect(quickCheck('test@coolshop.com')).toBe('placeholder');
    expect(quickCheck('owner@example.com')).toBe('placeholder');
    expect(quickCheck('logo@2x.png')).toBe('bad_syntax');
    expect(quickCheck('a..b@shop.com')).toBe('bad_syntax');
  });
  it('applies Gmail name rules', () => {
    expect(quickCheck('abc@gmail.com')).toBe('bad_syntax');
    expect(quickCheck('a_b_cdefg@gmail.com')).toBe('bad_syntax');
    expect(quickCheck('abcdef+shop@gmail.com')).toBe(null);
  });
});

describe('siteState', () => {
  it('detects closed Shopify stores and parked domains', () => {
    expect(siteState(200, '<h1>Sorry, this store is currently unavailable.</h1>')).toBe('closed');
    expect(siteState(200, 'This domain is for sale! Buy this domain')).toBe('parked');
    expect(siteState(402, '')).toBe('closed');
    expect(siteState(200, '<html>Shop our new collection</html>')).toBe('live');
    expect(siteState(503, '')).toBe('down');
  });
});

describe('verifier mapping', () => {
  it('maps MillionVerifier results', () => {
    expect(fromMillionVerifier('ok')).toBe('valid');
    expect(fromMillionVerifier('invalid')).toBe('mailbox_not_found');
    expect(fromMillionVerifier('catch_all')).toBe('catch_all');
    expect(fromMillionVerifier('error')).toBe(null);
    expect(PARKED_MX.test('mx76.mb1p.parkingcrew.net')).toBe(true);
    expect(PARKED_MX.test('aspmx.l.google.com')).toBe(false);
  });
});
