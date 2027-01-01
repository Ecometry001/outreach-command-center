import { connect } from 'node:tls';

// Minimal Gmail IMAP session for inbox tidying: trash whole threads, star + mark read buyer threads.
function session(host: string, port: number) {
  const sock = connect({ host, port, servername: host });
  let buf = '';
  let waiter: (() => void) | null = null;
  sock.setEncoding('latin1');
  sock.on('data', (d: string) => { buf += d; waiter?.(); });
  const until = (test: (s: string) => boolean, ms = 30000) => new Promise<string>((res, rej) => {
    const t = setTimeout(() => rej(new Error('IMAP timeout')), ms);
    const check = () => { if (test(buf)) { clearTimeout(t); const out = buf; buf = ''; waiter = null; res(out); } };
    waiter = check; check();
  });
  let n = 0;
  const cmd = async (c: string) => {
    const tag = `T${++n}`;
    sock.write(`${tag} ${c}\r\n`);
    const r = await until(s => new RegExp(`(^|\\r\\n)${tag} (OK|NO|BAD)[^\\r\\n]*\\r\\n`).test(s));
    if (!new RegExp(`${tag} OK`).test(r)) throw new Error(`IMAP failed: ${c.split(' ')[0]}`);
    return r;
  };
  return { ready: () => until(s => /\* OK/.test(s)), cmd, close: () => sock.end() };
}

const q = (s: string) => '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
const uids = (r: string) => (/\* SEARCH([^\r\n]*)/.exec(r)?.[1] ?? '').trim().split(/\s+/).filter(Boolean);

export async function gmailTidy(user: string, secret: string, srv: { imap_host?: string; imap_port?: number }, trash: string[], star: string[], raw = '', read: string[] = []) {
  // A star entry written as "r<thread id>" only marks that thread as read (no star).
  read = [...read, ...star.filter(t => /^r\d+$/.test(t)).map(t => t.slice(1))];
  const s = session(srv.imap_host || 'imap.gmail.com', srv.imap_port || 993);
  const out = { trashed: 0, starred: 0, read: 0, missing: 0, rawTrashed: 0 };
  try {
    await s.ready();
    await s.cmd(`LOGIN ${q(user)} ${q(secret)}`);
    const list = await s.cmd('LIST "" "*"');
    const trashBox = /\\Trash[^\r\n]*"([^"]+)"\r\n/.exec(list)?.[1] ?? '[Gmail]/Trash';
    await s.cmd('SELECT INBOX');
    for (const id of star.filter(t => /^\d+$/.test(t))) {
      const u = uids(await s.cmd(`UID SEARCH X-GM-THRID ${id}`));
      if (!u.length) { out.missing++; continue; }
      await s.cmd(`UID STORE ${u.join(',')} +FLAGS (\\Seen \\Flagged)`);
      out.starred++;
    }
    for (const id of read.filter(t => /^\d+$/.test(t))) {
      const u = uids(await s.cmd(`UID SEARCH X-GM-THRID ${id}`));
      if (!u.length) { out.missing++; continue; }
      await s.cmd(`UID STORE ${u.join(',')} +FLAGS (\\Seen)`);
      out.read++;
    }
    for (const id of trash.filter(t => /^\d+$/.test(t))) {
      const u = uids(await s.cmd(`UID SEARCH X-GM-THRID ${id}`));
      if (!u.length) { out.missing++; continue; }
      await s.cmd(`UID MOVE ${u.join(',')} ${q(trashBox)}`);
      out.trashed++;
    }
    if (raw) {
      const u = uids(await s.cmd(`UID SEARCH X-GM-RAW ${q(raw)}`));
      for (let i = 0; i < u.length; i += 500) await s.cmd(`UID MOVE ${u.slice(i, i + 500).join(',')} ${q(trashBox)}`);
      out.rawTrashed = u.length;
    }
    return out;
  } finally { s.close(); }
}


/** Splits an IMAP FETCH answer into one record per message, with each literal ({n}) as a named part. */
function fetchRecords(raw: string) {
  const out: { head: string; parts: string[] }[] = [];
  let i = 0;
  while (true) {
    const start = raw.indexOf('* ', i);
    if (start < 0) break;
    const lineEnd = raw.indexOf('\r\n', start);
    if (lineEnd < 0) break;
    let head = raw.slice(start, lineEnd);
    if (!/^\* \d+ FETCH/.test(head)) { i = lineEnd + 2; continue; }
    const parts: string[] = [];
    let pos = lineEnd + 2;
    let m: RegExpExecArray | null;
    while ((m = /\{(\d+)\}$/.exec(head))) {
      const n = Number(m[1]);
      parts.push(raw.slice(pos, pos + n));
      pos += n;
      const next = raw.indexOf('\r\n', pos);
      head += raw.slice(pos, next < 0 ? raw.length : next);
      pos = next < 0 ? raw.length : next + 2;
    }
    out.push({ head, parts });
    i = pos;
  }
  return out;
}

const mimeWords = (s: string) => s.replace(/=\?([^?]+)\?([QB])\?([^?]*)\?=\s*/gi, (_, _cs, enc, txt) => {
  try { return enc.toUpperCase() === 'B' ? Buffer.from(txt, 'base64').toString('utf8') : Buffer.from(txt.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (_m: string, h: string) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8'); } catch { return txt; }
});
const decodeQP = (s: string) => s.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
function readableText(raw: string) {
  let t = raw;
  const b64 = /Content-Transfer-Encoding:\s*base64\s*\r?\n\r?\n([A-Za-z0-9+/=\r\n]+)/i.exec(t);
  if (b64) { try { t = Buffer.from((b64[1] ?? "").replace(/\s+/g, ''), 'base64').toString('utf8'); } catch { /* keep */ } }
  else { t = Buffer.from(decodeQP(t), 'latin1').toString('utf8'); }
  return t.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/^--.*$/gm, '').replace(/^Content-[^\n]*$/gim, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Inbound mail in the last `days` days, read straight from Gmail (All Mail), one entry per thread,
 * with whether the newest message in that thread is ours (already answered).
 */
export async function gmailInbound(user: string, secret: string, srv: { imap_host?: string; imap_port?: number }, days = 4) {
  const s = session(srv.imap_host || 'imap.gmail.com', srv.imap_port || 993);
  try {
    await s.ready();
    await s.cmd(`LOGIN ${q(user)} ${q(secret)}`);
    const list = await s.cmd('LIST "" "*"');
    const all = /\\All[^\r\n]*"([^"]+)"\r\n/.exec(list)?.[1] ?? '[Gmail]/All Mail';
    await s.cmd(`SELECT ${q(all)}`);
    const u = uids(await s.cmd(`UID SEARCH X-GM-RAW ${q(`in:inbox newer_than:${days}d -from:me`)}`));
    if (!u.length) return [];
    const recs = fetchRecords(await s.cmd(`UID FETCH ${u.slice(-200).join(',')} (UID X-GM-THRID BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)] BODY.PEEK[TEXT]<0.2500>)`, ));
    const byThread = new Map<string, { thrid: string; uid: string; from: string; subject: string; date: string; text: string }>();
    for (const r of recs) {
      const thrid = /X-GM-THRID (\d+)/.exec(r.head)?.[1] ?? '';
      const uid = /UID (\d+)/.exec(r.head)?.[1] ?? '';
      const hdr = mimeWords((r.parts.find(x => /^(From|Subject|Date):/i.test(x)) ?? '').replace(/\r?\n[ \t]+/g, ' '));
      const from = /^From:\s*(.*)$/im.exec(hdr)?.[1]?.trim() ?? '';
      const subject = /^Subject:\s*(.*)$/im.exec(hdr)?.[1]?.trim() ?? '';
      const date = /^Date:\s*(.*)$/im.exec(hdr)?.[1]?.trim() ?? '';
      const text = readableText(r.parts.find(x => !/^(From|Subject|Date):/i.test(x)) ?? '').slice(0, 900);
      const prev = byThread.get(thrid);
      if (!prev || Number(uid) > Number(prev.uid)) byThread.set(thrid, { thrid, uid, from, subject, date, text });
    }
    const out = [];
    for (const t of byThread.values()) {
      const tu = uids(await s.cmd(`UID SEARCH X-GM-THRID ${t.thrid}`));
      const last = tu.map(Number).sort((a, b) => a - b).at(-1);
      let answered = false;
      if (last && last > Number(t.uid)) {
        const f = fetchRecords(await s.cmd(`UID FETCH ${last} (BODY.PEEK[HEADER.FIELDS (FROM)])`));
        answered = (f[0]?.parts[0] ?? '').toLowerCase().includes(user.toLowerCase());
      }
      out.push({ ...t, answered });
    }
    return out;
  } finally { s.close(); }
}

/** Reads one message of a thread in chunks: the newest message from `sender` (or newest overall). Returns size and a base64 slice. */
export async function gmailRawChunk(user: string, secret: string, srv: { imap_host?: string; imap_port?: number }, thrid: string, sender: string, offset = 0, len = 4000000) {
  const s = session(srv.imap_host || 'imap.gmail.com', srv.imap_port || 993);
  try {
    await s.ready();
    await s.cmd(`LOGIN ${q(user)} ${q(secret)}`);
    const list = await s.cmd('LIST "" "*"');
    const all = /\\All[^\r\n]*"([^"]+)"\r\n/.exec(list)?.[1] ?? '[Gmail]/All Mail';
    await s.cmd(`SELECT ${q(all)}`);
    if (!/^\d+$/.test(thrid)) throw new Error('bad thread id');
    const crit = sender ? `X-GM-THRID ${thrid} FROM ${q(sender)}` : `X-GM-THRID ${thrid}`;
    const u = uids(await s.cmd(`UID SEARCH ${crit}`)).map(Number).sort((a, b) => a - b);
    const uid = u.at(-1);
    if (!uid) return { uid: null, size: 0, data: '' };
    const sz = Number(/RFC822\.SIZE (\d+)/.exec(await s.cmd(`UID FETCH ${uid} (RFC822.SIZE)`))?.[1] ?? 0);
    const r = await s.cmd(`UID FETCH ${uid} (BODY.PEEK[]<${Math.max(0, offset)}.${Math.min(len, 6000000)}>)`);
    const m = /BODY\[\]<\d+> \{(\d+)\}\r\n/.exec(r);
    const data = m ? r.substr(m.index + m[0].length, Number(m[1])) : '';
    return { uid, size: sz, data: Buffer.from(data, 'latin1').toString('base64') };
  } finally { s.close(); }
}

/**
 * Spam check for one inbox: replies (messages answering one of ours) that Gmail put in Spam are moved back to the Inbox,
 * where the normal sync picks them up; delivery notices (bounces) found in Spam go to Trash.
 * Promotions and Updates are part of the Inbox in IMAP, so the normal sync already reads them.
 */
export async function rescueSpam(user: string, secret: string, srv: { imap_host?: string; imap_port?: number }, days = 21) {
  const s = session(srv.imap_host || 'imap.gmail.com', srv.imap_port || 993);
  const out = { rescued: 0, bounces: 0 };
  try {
    await s.ready();
    await s.cmd(`LOGIN ${q(user)} ${q(secret)}`);
    const list = await s.cmd('LIST "" "*"');
    const junk = /\\Junk[^\r\n]*"([^"]+)"\r\n/.exec(list)?.[1];
    const trashBox = /\\Trash[^\r\n]*"([^"]+)"\r\n/.exec(list)?.[1] ?? '[Gmail]/Trash';
    if (!junk) return out;
    await s.cmd(`SELECT ${q(junk)}`);
    const since = new Date(Date.now() - days * 86400000);
    const d = `${since.getUTCDate()}-${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][since.getUTCMonth()]}-${since.getUTCFullYear()}`;
    const bounce = uids(await s.cmd(`UID SEARCH SINCE ${d} OR FROM "mailer-daemon" FROM "postmaster"`));
    if (bounce.length) { await s.cmd(`UID MOVE ${bounce.join(',')} ${q(trashBox)}`); out.bounces = bounce.length; }
    const replies = uids(await s.cmd(`UID SEARCH SINCE ${d} HEADER In-Reply-To ""`));
    if (replies.length) { await s.cmd(`UID MOVE ${replies.join(',')} INBOX`); out.rescued = replies.length; }
    return out;
  } finally { s.close(); }
}
