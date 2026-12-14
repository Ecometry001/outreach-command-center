export const normalizeEmail = (email: string) => email.trim().toLowerCase();
export const validEmail = (email: string) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email);
export const normalizePassword = (value: string) => value.replace(/\s/g, '');
export function personalize(text: string, fields: Record<string, unknown>, random = Math.random): string {
  return text.replace(/\{\{\s*([^{}|]+?)(?:\|([^{}]*))?\s*\}\}/g, (_, key: string, fallback: string | undefined) => String(fields[key.trim()] || fallback || '')).replace(/\{([^{}]+\|[^{}]+)\}/g, (_, choices: string) => { const parts = choices.split('|'); return parts[Math.floor(random() * parts.length)] ?? ''; });
}
export function insideWindow(now: Date, timezone: string, days: number[], start: number, end: number) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(now);
  const weekday = parts.find(p => p.type === 'weekday')?.value ?? '';
  const day = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(weekday);
  const hour = Number(parts.find(p => p.type === 'hour')?.value ?? 0);
  return days.includes(day) && hour >= start && hour < end;
}
export function classifyReply(from: string, subject: string, headers: Record<string,string>) {
  if (/mailer-daemon|postmaster/i.test(from) || /delivery (status notification|failure)|undeliver(ed|able)|returned mail/i.test(subject)) return 'bounce';
  if ((headers['auto-submitted'] && headers['auto-submitted'] !== 'no') || headers['x-autoreply'] || headers['x-autorespond'] || /out of (the )?office|automatic reply|auto.?reply|on vacation/i.test(subject)) return 'auto';
  return 'reply';
}
export function randomGap(min: number, max: number, random = Math.random) { return min + Math.floor(random() * (max - min + 1)); }
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false;
  for (let i=0;i<text.length;i++) { const c=text[i]; if(c==='"') { if(quoted && text[i+1]==='"') { cell+='"';i++; } else quoted=!quoted; } else if(c===','&&!quoted) { row.push(cell);cell=''; } else if((c==='\n'||c==='\r')&&!quoted) { if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);if(row.some(Boolean))rows.push(row);row=[];cell=''; } else cell+=c; }
  if(quoted)throw new Error('The CSV contains an unclosed quotation mark.');
  row.push(cell);if(row.some(Boolean))rows.push(row);return rows;
}

const SPAM_WORDS = ['free','guarantee','guaranteed','100%','act now','urgent','limited time','click here','buy now','cash','winner','congratulations','risk-free','no obligation','earn money','make money','double your','best price','cheap','discount','% off','order now','special promotion','this isn\'t spam','dear friend','increase sales','increase traffic','amazing','incredible deal','once in a lifetime','apply now','call now','get paid','extra income','lowest price','no cost','save big','unsubscribe'];

/** Quick content check for things that commonly push cold emails into spam. */
export function spamCheck(subject: string, body: string) {
  const text = `${subject}\n${body}`;
  const lower = text.toLowerCase();
  const warnings: string[] = [];
  const words = SPAM_WORDS.filter(w => lower.includes(w));
  if (words.length) warnings.push(`Spam-trigger words: ${words.slice(0, 6).join(', ')}`);
  const links = (text.match(/https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|co|shop|store|app)\b/gi) ?? []).length;
  if (links > 0) warnings.push(`${links} link${links > 1 ? 's' : ''} found — first emails without links land in the inbox more often`);
  if (/[A-Z]{5,}/.test(text.replace(/\{\{[^}]*\}\}/g, ''))) warnings.push('Words in ALL CAPS');
  if ((text.match(/!/g) ?? []).length > 2) warnings.push('Too many exclamation marks');
  if (/\$\d|£\d|€\d|₦\d/.test(text)) warnings.push('Money amounts in the email');
  const wordCount = body.trim().split(/\s+/).filter(Boolean).length;
  if (wordCount > 150) warnings.push(`Long email (${wordCount} words) — under 120 works best`);
  if (wordCount < 15) warnings.push('Very short email — add a sentence or two of real context');
  if (subject.length > 60) warnings.push('Long subject line — keep it under 50 characters');
  if (/\{\{|\}\}/.test(text) === false && wordCount > 0 && !/\b(you|your)\b/i.test(body)) warnings.push('Not personal — use {{first_name}} or {{company}}');
  const score = Math.max(0, 10 - warnings.length * 2);
  return { score, warnings };
}
