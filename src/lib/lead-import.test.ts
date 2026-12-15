import { describe, expect, test } from 'vitest';
import { buildEmailList, buildLeads, extractEmails, guessColumn, parseTable, type Mapping } from './lead-import';

describe('lead import', () => {
  test('finds every email in messy cells and drops junk', () => {
    expect(extractEmails('Phone: 1-888, Unvalidated email: Support@Weilianda.com, Validated email: leon@weilianda.com; logo@2x.png, test@example.com')).toEqual(['support@weilianda.com', 'leon@weilianda.com']);
  });

  test('parses quotes, commas and line breaks inside cells, semicolons and BOM', () => {
    const rows = parseTable('﻿Domain;Name;Emails\r\nshop.com;"Shop; Inc";"a@shop.com\nb@shop.com"\r\n');
    expect(rows).toEqual([['Domain', 'Name', 'Emails'], ['shop.com', 'Shop; Inc', 'a@shop.com\nb@shop.com']]);
  });

  test('StoreIndex-style export: one best email per store, every store kept', () => {
    const csv = [
      'Domain,Name,Main categories,Contacts and socials',
      'weiliandahome.com,Weilianda,Furniture,"Phone: 1-888, Unvalidated email: support@weiliandahome.com, Unvalidated email: leon@weiliandahome.com, Facebook: facebook.com/x"',
      'alexia-thelabel.com,Alexia,Clothing,"Unvalidated email: info@alexia-thelabel.com, Validated email: monefex@gmail.com"',
      'originalw8.com,My Store,,-',
      'stonefruitmn.com,Stone Fruit,,"Validated email: stonefruitmn@gmail.com, Instagram: instagram.com/x"',
    ].join('\n');
    const rows = parseTable(csv);
    const map = (rows[0] ?? []).map(h => guessColumn(h, rows[0] ?? [])) as Mapping[];
    expect(map).toEqual(['website', 'company', 'custom', 'email']);
    const best = buildLeads(rows, map, 'best');
    expect(best.stats).toMatchObject({ rows: 4, rowsWithEmail: 3, rowsWithout: 1, contacts: 3 });
    expect(best.contacts.map(c => c.email)).toEqual(['leon@weiliandahome.com', 'monefex@gmail.com', 'stonefruitmn@gmail.com']);
    expect(best.contacts[0]).toMatchObject({ company: 'Weilianda', website: 'weiliandahome.com', custom_fields: { main_categories: 'Furniture' } });
    const all = buildLeads(rows, map, 'all');
    expect(all.contacts.length).toBe(5);
  });

  test('no email column marked: still finds emails anywhere in the row', () => {
    const rows = parseTable('store,notes\nabc.com,write to owner@abc.com please\n');
    const { contacts } = buildLeads(rows, ['website', 'custom'], 'best');
    expect(contacts.map(c => c.email)).toEqual(['owner@abc.com']);
  });

  test('a 20,000-row file keeps every row that has an email', () => {
    const lines = ['domain,email'];
    for (let i = 0; i < 20000; i++) lines.push(`store${i}.com,${i % 10 === 0 ? '' : `hello${i}@store${i}.com`}`);
    const rows = parseTable(lines.join('\n'));
    const { stats } = buildLeads(rows, ['website', 'email'], 'best');
    expect(stats).toMatchObject({ rows: 20000, rowsWithEmail: 18000, contacts: 18000 });
  });

  test('pasted list: any separators, duplicates removed', () => {
    const r = buildEmailList('a@x.com, b@y.com\nA@X.com; c@gmail.com  d@z.io');
    expect(r.contacts.map(c => c.email)).toEqual(['a@x.com', 'b@y.com', 'c@gmail.com', 'd@z.io']);
    expect(r.contacts[2]?.website).toBe('');
    expect(r.contacts[0]?.website).toBe('x.com');
  });
});
