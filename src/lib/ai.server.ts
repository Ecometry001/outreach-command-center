// AI helpers on Lovable's AI Gateway. Server-only: the key never reaches the browser.
const GATEWAY = 'https://ai.gateway.lovable.dev/v1/chat/completions';
const MODEL = 'google/gemini-2.5-flash';

type Message = { role: 'system' | 'user' | 'assistant'; content: string };

export async function ask(messages: Message[], temperature = 0.7): Promise<string> {
  const key = process.env['LOVABLE_API_KEY'];
  if (!key) throw new Error('AI is not enabled for this project yet.');
  const res = await fetch(GATEWAY, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: MODEL, messages, temperature }),
  });
  if (res.status === 429) throw new Error('AI is busy right now. Please try again in a minute.');
  if (res.status === 402) throw new Error('AI usage limit reached on your Lovable plan.');
  if (!res.ok) throw new Error(`AI request failed (${res.status}).`);
  const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return json.choices?.[0]?.message?.content?.trim() ?? '';
}

export async function askJson<T>(messages: Message[], temperature = 0.3): Promise<T> {
  const text = await ask(messages, temperature);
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
  ]);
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
