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
