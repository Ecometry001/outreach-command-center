// AI helpers. Server-only: keys never reach the browser.
// Uses Lovable's AI Gateway first; when the Lovable plan's AI allowance runs out, it switches to a
// Google AI (Gemini) key saved in Settings, and switches back automatically once Lovable works again.
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '@/integrations/supabase/client.server';

const GATEWAY = 'https://ai.gateway.lovable.dev/v1/chat/completions';
// Newest first. If a model has been retired (404), the next one is tried.
const MODELS = ['google/gemini-3.8-flash', 'google/gemini-3.5-flash-lite', 'google/gemini-3.7-flash', 'google/gemini-2.5-flash'];
const GOOGLE = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
const GOOGLE_MODELS = ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'];

type Message = { role: 'system' | 'user' | 'assistant'; content: string };

let lovableOutUntil = 0;
let keyCache: { at: number; key: string } | null = null;

/** The saved Google AI key (the app admin's first, otherwise any account's). Cached for a minute. */
async function googleKey() {
  if (keyCache && Date.now() - keyCache.at < 60_000) return keyCache.key;
  const admin = supabaseAdmin as unknown as SupabaseClient;
  const [{ data: owners }, { data }] = await Promise.all([admin.from('app_owners').select('user_id'), admin.from('app_settings').select('user_id,ai_api_key').neq('ai_api_key', '')]);
  const ownerIds = new Set(((owners ?? []) as { user_id: string }[]).map(o => o.user_id));
  const rows = (data ?? []) as { user_id: string; ai_api_key: string }[];
  const key = (rows.find(r => ownerIds.has(r.user_id)) ?? rows[0])?.ai_api_key ?? '';
  keyCache = { at: Date.now(), key };
  return key;
}

const answer = async (res: Response) => ((await res.json()) as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content?.trim() ?? '';

/** Quick sorting jobs use the light models first. No single request may take longer than this, so background jobs never pile up. */
const FAST = (models: string[]) => [...models].sort((a, b) => Number(b.includes('lite')) - Number(a.includes('lite')));
async function post(url: string, key: string, model: string, messages: Message[], temperature: number, waitMs: number) {
  try {
    return await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify({ model, messages, temperature }), signal: AbortSignal.timeout(waitMs) });
  } catch { throw new Error('AI is busy right now. Please try again in a minute.'); }
}

export async function ask(messages: Message[], temperature = 0.7, fast = false): Promise<string> {
  const lovable = process.env['LOVABLE_API_KEY'];
  if (lovable && Date.now() > lovableOutUntil) {
    for (const model of fast ? FAST(MODELS) : MODELS) {
      const res = await post(GATEWAY, lovable, model, messages, temperature, fast ? 15_000 : 30_000);
      if (res.ok) return answer(res);
      if (res.status === 429) { lovableOutUntil = Date.now() + 60_000; break; } // Lovable is busy: use the Google key meanwhile
      if (res.status === 402) { lovableOutUntil = Date.now() + 10 * 60_000; break; } // allowance used up: use the Google key for the next 10 minutes, then try Lovable again
      if (res.status !== 404 && res.status !== 400) throw new Error(`AI request failed (${res.status}).`);
    }
  }
  const key = await googleKey();
  if (!key) throw new Error('AI usage limit reached on your Lovable plan. Add a free Google AI key in Settings to keep AI features working.');
  let retired = 0;
  for (const model of fast ? FAST(GOOGLE_MODELS) : GOOGLE_MODELS) {
    const res = await post(GOOGLE, key, model, messages, temperature, fast ? 15_000 : 30_000);
    if (res.ok) return answer(res);
    if (res.status === 404) { retired++; continue; } // retired, or not offered to this key: try the next one
    if (res.status === 429 || res.status === 503) continue; // that model is at its free limit: try the lighter one
    if (res.status === 400 || res.status === 401 || res.status === 403) throw new Error('Your Google AI key was rejected. Check it in Settings (it should start with "AIza").');
    throw new Error(`AI request failed (${res.status}).`);
  }
  throw new Error(retired === GOOGLE_MODELS.length ? 'The AI models this app uses are no longer offered. The app needs an update.' : 'AI is busy right now. Please try again in a minute.');
}

export async function askJson<T>(messages: Message[], temperature = 0.3, fast = false): Promise<T> {
  const text = await ask(messages, temperature, fast);
  const match = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
  if (!match) throw new Error('AI returned an unexpected answer.');
  return JSON.parse(match[0]) as T;
}

export const REPLY_CATEGORIES = ['interested', 'question', 'not_interested', 'unsubscribe', 'out_of_office', 'wrong_person', 'other'] as const;
export type ReplyCategory = (typeof REPLY_CATEGORIES)[number];

/** Reads a prospect's reply and sorts it. */
export async function classifyReply(subject: string, body: string) {
  const result = await askJson<{ category: string; summary: string }>([
    { role: 'system', content: `You sort replies to cold sales emails. Answer only with JSON: {"category": one of ${REPLY_CATEGORIES.join(', ')}, "summary": "max 15 words"}.
interested = wants to talk, asks for price/call/details positively. question = asks something but not clearly interested. not_interested = declines. unsubscribe = asks to stop/remove/no more emails. out_of_office = automatic away message. wrong_person = not the right contact or refers someone else.` },
    { role: 'user', content: `Subject: ${subject}\n\n${body.slice(0, 4000)}` },
  ], 0.3, true);
  const category = (REPLY_CATEGORIES as readonly string[]).includes(result.category) ? (result.category as ReplyCategory) : 'other';
  return { category, summary: String(result.summary ?? '').slice(0, 200) };
}

/** Turns a web page into short readable text for the AI. */
export async function readWebsite(url: string) {
  const target = /^https?:\/\//i.test(url) ? url : `https://${url}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(target, { signal: controller.signal, headers: { 'user-agent': 'Mozilla/5.0 (compatible; OutreacherPro/1.0)' } });
    if (!res.ok) return '';
    const html = (await res.text()).slice(0, 400_000);
    const title = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] ?? '';
    const description = /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)/i.exec(html)?.[1] ?? '';
    const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();
    return `Title: ${title}\nDescription: ${description}\nPage text: ${text.slice(0, 3500)}`;
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

/** Writes one personal opening sentence about the lead's business. */
export async function writeFirstLine(lead: { company: string; website: string; first_name: string }, site: string, offer: string) {
  return ask([
    { role: 'system', content: `You write the first line of a cold email. One sentence, max 25 words, specific to this business, sounds like a real person noticed something about their store or website. No flattery clichés, no links, no emojis, no greeting, no pitch. Plain text only.${offer ? ` Context of what the sender offers (do not pitch it): ${offer}` : ''}` },
    { role: 'user', content: `Business: ${lead.company || 'unknown'}\nWebsite: ${lead.website}\n${site || 'Website could not be read — write a safe, specific-sounding line from the business name only.'}` },
  ], 0.8).then(line => line.replace(/^["']|["']$/g, '').split('\n')[0]!.trim());
}

/** Drafts an answer to a prospect's reply. */
export async function draftReply(thread: { mine: boolean; body: string }[], offer: string, bookingLink: string) {
  const history = thread.slice(-6).map(m => `${m.mine ? 'ME' : 'PROSPECT'}: ${m.body.slice(0, 1500)}`).join('\n\n');
  return ask([
    { role: 'system', content: `You write short, friendly, human email replies for a freelancer doing cold outreach. Reply to the PROSPECT's last message. 2–5 sentences, plain text, no subject line, no placeholders in brackets. Move toward a call or next step.${offer ? ` What I offer: ${offer}.` : ''}${bookingLink ? ` If suggesting a call, include this booking link: ${bookingLink}` : ''} Sign off with just "Best,".` },
    { role: 'user', content: history },
  ], 0.7);
}

/** Writes a full outreach sequence. */
export async function writeSequence(input: { offer: string; audience: string; tone: string; steps: number }) {
  const result = await askJson<{ steps: { subject: string; body: string; wait_days: number }[] }>([
    { role: 'system', content: `You write cold email sequences that land in the inbox. Rules: plain text, short (50–110 words for email 1, 30–70 for follow-ups), no links, no images, no spam words (free, guarantee, discount, act now...), no ALL CAPS, max one question mark. Personalize with {{first_name|there}} and {{company|your store}}. If {{ai_line}} is useful, start email 1 with it on its own line. Use spintax for 2–3 small phrases like {Hi|Hey}. Follow-ups are replies in the same thread, so their subject is ignored. Answer only JSON: {"steps":[{"subject":"","body":"","wait_days":0}, ...]} with wait_days 0 for email 1 and 2–4 for follow-ups.` },
    { role: 'user', content: `Offer: ${input.offer}\nAudience: ${input.audience}\nTone: ${input.tone}\nNumber of emails including follow-ups: ${input.steps}` },
  ], 0.8);
  return (result.steps ?? []).slice(0, 8).map((s, i) => ({ subject: String(s.subject || 'follow-up').slice(0, 200), body: String(s.body ?? ''), wait_days: i === 0 ? 0 : Math.max(1, Math.min(30, Number(s.wait_days) || 3)) }));
}

/** Rewrites an email to land in the inbox and adds natural variation. */
export async function improveEmail(subject: string, body: string) {
  return askJson<{ subject: string; body: string }>([
    { role: 'system', content: 'Rewrite this cold email so it is more likely to land in the inbox and get a reply: shorter, plain, human, specific, no links, no spam words, no ALL CAPS. Keep every {{variable}} exactly as written. Add spintax like {Hi|Hey} to 2–4 small phrases so each send is slightly different. Answer only JSON: {"subject":"","body":""}.' },
    { role: 'user', content: `Subject: ${subject}\n\n${body}` },
  ], 0.7);
}
