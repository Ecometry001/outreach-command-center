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

export async function gmailTidy(user: string, secret: string, srv: { imap_host?: string; imap_port?: number }, trash: string[], star: string[], raw = '') {
  const s = session(srv.imap_host || 'imap.gmail.com', srv.imap_port || 993);
  const out = { trashed: 0, starred: 0, missing: 0, rawTrashed: 0 };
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
