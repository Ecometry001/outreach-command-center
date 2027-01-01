// Writes one personal first email per store from its own homepage and About page (StoreRadar new stores).
// Only facts found on the store's pages may be used; the result is saved on the contact (pz_subject / pz_body).
import type { SupabaseClient } from '@supabase/supabase-js';
import { dominantGoods, representativeTitles, storeName, type ScanProduct } from './site-scan';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
async function get(url: string, ms = 8000, cap = 500_000) {
  try {
    const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(ms), headers: { 'user-agent': UA, accept: 'text/html,application/json', 'accept-language': 'en-US,en;q=0.9' } });
    return { status: r.status, text: r.ok ? (await r.text()).slice(0, cap) : '' };
  } catch { return { status: 0, text: '' }; }
}
const plain = (html: string) => html.replace(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

type C = { id: string; email: string; company: string; website: string; custom_fields: Record<string, string> | null };

const SYSTEM = `You write the first email from Mr Abdul (Ecomertry Digital, he helps new online stores build a strong foundation) to the owner of a Shopify store that opened in the last few days.
Use ONLY facts that appear in the store text you are given. Never invent a name, city, story, product or number. The product names come from the store's own catalogue in arbitrary order and can include unrelated or leftover items: mention only products that fit what the store mainly sells (see "What most of the store sells" and the homepage), and never describe their niche, market or customers as anything the homepage and product names do not clearly show. If the store sells a mixed range, do not name a niche at all. If the owner's first name is clearly written on the store (for example "Hi, I'm Lizamarie"), greet them by that name; otherwise start with "Hi there,".
Tone: warm, friendly, genuinely impressed, human, like a person who really looked at their store. No criticism of anything, no problems, no prices, no links, no claims about their traffic or sales.
Structure (about 130 to 180 words):
1. Greeting, hope they are well and enjoying the holidays, congratulations on opening the store.
2. What impressed you, with 2 or 3 specific real details: their story or mission from the About page if there is one, real product or collection names, what makes the brand special.
3. One or two sentences on why their niche or market is a good one to be in.
4. Because you can see the potential, you'd love to share some feedback: a few things that would help them build a strong foundation from the start, so the brand grows steadily and 2027 becomes a productive year for them.
5. Ask permission: "Would it be okay if I share it with you?"
End the body with that question. Do not add any sign-off, name or signature (it is added automatically).
Subject: short, warm, personal, under 8 words, with their first name or store name. Make it specific to this store and vary the wording: do not use the phrase "I love what you're building"; for example "Your Puerto Rico wellness tees, Lizamarie", "Congrats on launching Eden Acres Farm", "A note on Uplyen's travel cases". No "Re:", no emojis, no all caps.
Write the subject and the whole email in the main language of the store text (for example French for a French store, German for a German store); if the store is in English or you are unsure, write in English. Translate the meaning naturally, keeping the same warm tone and structure. Only if there is too little real content to write anything specific and true, answer {"ok": false, "reason": "..."}.
Answer only with JSON: {"ok": true, "first_name": "", "subject": "", "body": ""}`;

/** The backup email when the AI is resting. Says only what the store's own pages show: whole product names that fit the store,
 *  and what it mainly sells only when at least half of the catalogue is that one thing. */
function template(store: string, picks: string[], item: string) {
  const list = picks.length <= 1 ? (picks[0] ?? '') : `${picks.slice(0, -1).join(', ')} and ${picks.at(-1)}`;
  const looked = picks.length ? `${list} stood out to me, and you can tell real thought went into putting the collection together.` : 'You can tell real thought went into putting the collection together.';
  const nicheLine = item !== 'products' ? `You've chosen a great space too. People love discovering new ${item} at the start of a new year.` : "You've chosen a great time to launch, too. People love discovering new brands at the start of a new year.";
  const body = `Hi there,\n\nI hope you're well and enjoying the holidays, and congratulations on launching ${store}!\n\nI came across your store this week and really liked what I saw. ${looked} ${nicheLine}\n\nBecause I can see the potential in what you're building, I'd love to share some feedback: a few things that would help you build a strong foundation from the start, so ${store} grows steadily and 2027 becomes a really productive year for you.\n\nWould it be okay if I share it with you?`;
  return { ok: true as const, subject: `Congrats on launching ${store}`, body, first_name: '' };
}

let aiDownUntil = 0; // after the AI says it is at its limit, use the template for a while
export async function writeOne(c: C) {
  const host = (c.website || '').replace(/^https?:\/\//i, '').replace(/\/.*$/, '').trim();
  if (!host) return { ok: false, reason: 'no website' };
  const [home, json] = await Promise.all([get(`https://${host}/`), get(`https://${host}/products.json?limit=100`, 8000, 2_000_000)]);
  if (home.status !== 200 || !home.text) return { ok: false, reason: `site ${home.status}` };
  const aboutPath = /href="(\/pages\/(?:about|about-us|our-story|story|who-we-are|our-mission|mission)[a-z0-9-]*)"/i.exec(home.text)?.[1];
  const about = aboutPath ? await get(`https://${host}${aboutPath}`, 7000) : { status: 0, text: '' };
  let prods: ScanProduct[] = [];
  try { prods = ((JSON.parse(json.text) as { products?: ScanProduct[] }).products ?? []).map(p => ({ title: String(p.title ?? ''), handle: String(p.handle ?? ''), ...(p.product_type ? { product_type: p.product_type } : {}) })); } catch { prods = []; }
  const titles = prods.slice(0, 25).map(p => p.title);
  const f = c.custom_fields ?? {};
  const store = storeName(f['scan_store'] || c.company || '', host);
  const lang = (/<html[^>]*\blang="([a-z]{2})/i.exec(home.text)?.[1] ?? f['sr_language'] ?? 'en').toLowerCase();
  const goods = dominantGoods(prods).noun;
  // Only what the store itself shows. The lead file's niche / product counts come from a third-party database and are often wrong, so they are not used.
  const facts = [`Store name: ${store}`, `Website: ${host}`, f['sr_country'] && `Country: ${f['sr_country']}`, `What most of the store sells: ${goods === 'products' ? '(a mixed range, so do not name one niche)' : goods}`, f['sr_instagram'] && 'Has an Instagram page', f['sr_tiktok'] && 'Has a TikTok page'].filter(Boolean).join('\n');
  const text = `${facts}\n\nProduct names: ${titles.join(' | ')}\n\nHOMEPAGE TEXT:\n${plain(home.text).slice(0, 3500)}\n\nABOUT PAGE TEXT:\n${about.status === 200 ? plain(about.text).slice(0, 3000) : '(no about page)'}`;
  const { askJson } = await import('./ai.server');
  let r: { ok: boolean; reason?: string; first_name?: string; subject?: string; body?: string };
  try { if (Date.now() < aiDownUntil) throw new Error('AI resting'); r = await askJson<{ ok: boolean; reason?: string; first_name?: string; subject?: string; body?: string }>([{ role: 'system', content: SYSTEM }, { role: 'user', content: text }], 0.6, true);
  } catch (e) {
    if (!(e instanceof Error && e.message === 'AI resting')) aiDownUntil = Date.now() + 15 * 60_000;
    // The backup email is English only: a store in another language waits for the AI instead of getting English text full of foreign product names.
    if (lang !== 'en') return { ok: false, reason: 'busy: waiting for the AI to write in the store\'s language' };
    r = template(store, representativeTitles(prods, store, home.text, 3), goods);
  }
  if (!r.ok || !r.body || !r.subject) return { ok: false, reason: r.reason || 'no draft' };
  const body = r.body.trim().replace(/\n+\s*(warm wishes|best wishes|best regards|kind regards|best|regards|cheers)[,!]?\s*(\n[^\n]{0,40}){0,3}\s*$/i, '').trim();
  return { ok: true, subject: r.subject.trim().replace(/^re:\s*/i, ''), body, first_name: r.first_name ?? '' };
}

/** Drafts emails for contacts marked pz_want=1 that have none yet. */
export const PZ_CAMPAIGN = 'e7700000-0000-4d00-8000-24dec0000002';
export async function writePersonal(db: SupabaseClient, budgetMs: number, concurrency = 6, offset = 0) {
  const stop = Date.now() + budgetMs; let done = 0, ok = 0; const seen = new Set<string>();
  while (Date.now() < stop - 20000) {
    const { data } = await db.from('contacts').select('id,user_id,email,company,website,custom_fields').eq('custom_fields->>pz_want', '1').is('custom_fields->>pz_at', null).range(offset, offset + concurrency + seen.size);
    const batch = ((data ?? []) as unknown as C[]).filter(c => !seen.has(c.id)).slice(0, concurrency);
    if (!batch.length) break;
    batch.forEach(c => seen.add(c.id));
    await Promise.all(batch.map(async c => {
      let r: Awaited<ReturnType<typeof writeOne>>;
      try { r = await writeOne(c); } catch (e) { r = { ok: false, reason: e instanceof Error ? e.message.slice(0, 120) : 'error' }; }
      if (!r.ok && /busy|limit|429/i.test(r.reason ?? '')) return; // try again later
      const custom = { ...(c.custom_fields ?? {}), pz_at: new Date().toISOString(), pz_ok: r.ok ? '1' : '0', pz_subject: r.ok ? (r as { subject: string }).subject : '', pz_body: r.ok ? (r as { body: string }).body : '', pz_name: r.ok ? (r as { first_name: string }).first_name : '', pz_note: r.ok ? '' : (r.reason ?? ''), pz_v: '2' };
      await db.from('contacts').update({ custom_fields: custom }).eq('id', c.id);
      if (r.ok) { // joins the live campaign straight away
        const { data: camp } = await db.from('campaigns').select('id,user_id,state').eq('id', PZ_CAMPAIGN).maybeSingle();
        const cp = camp as { id: string; user_id: string; state: string } | null;
        if (cp && cp.state === 'active') await db.from('enrollments').insert({ campaign_id: cp.id, contact_id: c.id, user_id: cp.user_id, due_at: new Date().toISOString(), status: 'pending', step_position: 0 } as never);
      }
      done++; if (r.ok) ok++;
    }));
  }
  return { done, ok };
}
