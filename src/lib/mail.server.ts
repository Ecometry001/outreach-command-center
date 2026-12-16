import { connect, type TLSSocket } from 'node:tls';
import { Buffer } from 'node:buffer';
import PostalMime from 'postal-mime';

class Wire {
  socket: TLSSocket; buffer = Buffer.alloc(0); failure: Error | null = null;
  wake: (() => void) | null = null;
  constructor(host: string, port: number) {
    this.socket = connect({ host, port, servername: host, rejectUnauthorized: true });
    this.socket.on('data', (chunk: Buffer) => { this.buffer=Buffer.concat([this.buffer,chunk]); if(this.buffer.length>6_000_000)this.fail(new Error('Message is too large to process safely.')); this.wake?.(); });
    this.socket.on('error', () => this.fail(new Error('Could not connect to Gmail. Check your connection and try again.')));
    this.socket.on('end', () => this.fail(new Error('Gmail closed the connection. Please test the inbox again.')));
  }
  fail(error: Error) { this.failure=error;this.wake?.(); }
  async read(done: (buffer: Buffer) => boolean, timeoutMs = 12000) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try { return await new Promise<Buffer>((resolve,reject) => { const check=()=>{if(this.failure)reject(this.failure);else if(done(this.buffer)){const result=this.buffer;this.buffer=Buffer.alloc(0);resolve(result);}}; this.wake=check;timer=setTimeout(()=>{this.fail(new Error('Gmail did not respond in time. Try testing again.'));},timeoutMs); check(); }); } finally { if(timer)clearTimeout(timer);this.wake=null; }
  }
  write(line: string) { this.socket.write(line+'\r\n'); }
  close() { this.socket.destroy(); }
}
const cleanHeader = (value: string) => value.replace(/[\r\n]/g, ' ').trim();
const header = (value: string) => /^[\x20-\x7e]*$/.test(value) ? cleanHeader(value) : `=?UTF-8?B?${Buffer.from(cleanHeader(value)).toString('base64')}?=`;
/** Quoted-printable body (how normal mail clients send plain text), with SMTP dot-stuffing. */
export function quotedPrintable(text: string) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  return lines.map(line => {
    const bytes = Buffer.from(line, 'utf8');
    let out = '', len = 0;
    const push = (piece: string) => { if (len + piece.length > 75) { out += '=\r\n'; len = 0; } out += piece; len += piece.length; };
    bytes.forEach((b, i) => {
      const last = i === bytes.length - 1;
      const safe = (b >= 33 && b <= 126 && b !== 61) || ((b === 32 || b === 9) && !last);
      push(safe ? String.fromCharCode(b) : '=' + b.toString(16).toUpperCase().padStart(2, '0'));
    });
    return out;
  }).join('\r\n').replace(/(^|\r\n)\./g, '$1..');
}
const displayName = (name: string) => /^[\x20-\x7e]*$/.test(name) ? `"${cleanHeader(name).replace(/["\\]/g, '')}"` : header(name);
export function mailError(error: unknown) {
  const m = error instanceof Error ? error.message : String(error ?? '');
  const said = (/(?:says?|said):\s*([\s\S]*)$/.exec(m)?.[1] ?? '').replace(/\s+/g, ' ').trim().slice(0, 220);
  const quote = said ? ` (Server says: ${said})` : '';
  if (/web ?login required|WEBALERT|5\.7\.14|log ?in (via|with) your web browser|please log in/i.test(m)) return `Google blocked this sign-in because it came from a new place (the app's server). Fix: open Gmail for this account in a browser, look for the security alert "Was this you?" (or check myaccount.google.com/notifications) and confirm it was you, then tap Test again.${quote}`;
  if (/application-specific password required|5\.7\.9/i.test(m)) return `Google needs an App Password here, not your normal Gmail password. Create one at myaccount.google.com/apppasswords (2-Step Verification must be on).${quote}`;
  if (/too many|try again later|temporar|throttl|rate limit/i.test(m)) return `The mail provider is limiting sign-ins for this account right now. Wait 15–30 minutes, then test again.${quote}`;
  if (/account (is |has been )?(disabled|suspended|locked)|suspended|disabled for this account/i.test(m)) return `The provider says this account is disabled or locked. Sign in to it in a browser to fix it, then test again.${quote}`;
  if (/535|534|authenticat|invalid credentials|login failed|not accepted|AUTHENTICATIONFAILED/i.test(m)) return `Wrong password. For Gmail/Google Workspace, use a 16-letter App Password (2-Step Verification on, then myaccount.google.com/apppasswords) — your normal Gmail password won't work. Other providers may also need an app password.${quote}`;
  if (/^(SMTP: )?5\d\d/.test(m)) return 'The mail server refused this email: ' + m.replace(/^SMTP: /, '').slice(0, 200);
  return `Could not connect to the mail server. Check the server settings, that IMAP is enabled, and try again.${quote || (m ? ` (${m.slice(0, 140)})` : '')}`;
}
async function smtpReply(wire: Wire, expected: number) { const raw=await wire.read(b=>/^\d{3} [^\r\n]*\r\n$/m.test(b.toString())); const lines=raw.toString().trim().split('\r\n'); const last=lines.at(-1)??''; if(Number(last.slice(0,3))!==expected)throw new Error(`${last.slice(0,3)} server says: ${lines.map(l=>l.slice(4)).join(' ').slice(0,400)}`); }
export type MailServer = { smtp_host?: string; smtp_port?: number; imap_host?: string; imap_port?: number };
async function smtpLogin(email: string, password: string, srv: MailServer = {}) { const wire=new Wire(srv.smtp_host||'smtp.gmail.com',srv.smtp_port||465);try { await smtpReply(wire,220);wire.write('EHLO outreachpro');await smtpReply(wire,250);wire.write('AUTH PLAIN '+Buffer.from(`\0${email}\0${password}`).toString('base64'));await smtpReply(wire,235);return wire; }catch(error){wire.close();throw error;} }
export async function sendMail(inbox: { email: string; sender_name: string; signature: string } & MailServer, password: string, mail: {to:string;subject:string;body:string;messageId:string;inReplyTo?:string;references?:string}) {
  const wire=await smtpLogin(inbox.email,password,inbox);
  try { wire.write(`MAIL FROM:<${inbox.email}>`);await smtpReply(wire,250);wire.write(`RCPT TO:<${mail.to}>`);await smtpReply(wire,250);wire.write('DATA');await smtpReply(wire,354);
    const body=mail.body+(inbox.signature?'\n\n'+inbox.signature:'');
    const encoded=quotedPrintable(body);
    const headers=[`From: ${displayName(inbox.sender_name)} <${inbox.email}>`,`To: ${mail.to}`,`Subject: ${header(mail.subject)}`,`Date: ${new Date().toUTCString()}`,`Message-ID: ${cleanHeader(mail.messageId)}`,'MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: quoted-printable'];
    if(mail.inReplyTo)headers.push(`In-Reply-To: ${cleanHeader(mail.inReplyTo)}`);if(mail.references)headers.push(`References: ${cleanHeader(mail.references)}`);
    wire.write(headers.join('\r\n')+'\r\n\r\n'+encoded+'\r\n.');await smtpReply(wire,250);wire.write('QUIT');
  } finally { wire.close(); }
}
class Imap {
  wire: Wire; tag=0;
  constructor(srv: MailServer = {}) { this.wire=new Wire(srv.imap_host||'imap.gmail.com',srv.imap_port||993); }
  async command(command: string) { const tag=`A${++this.tag}`;this.wire.write(`${tag} ${command}`);const response=await this.wire.read(b=>new RegExp(`(?:^|\\r\\n)${tag} (?:OK|NO|BAD)[^\\r\\n]*\\r\\n`).test(b.toString())); if(!new RegExp(`${tag} OK`).test(response.toString())){const reply=(new RegExp(`${tag} (?:NO|BAD)([^\\r\\n]*)`).exec(response.toString())?.[1]??'').trim();throw new Error(`IMAP ${command.startsWith('LOGIN')?'authentication':'command'} failed, server says: ${reply.slice(0,300)}`);}return response; }
  async login(email:string,password:string) { await this.wire.read(b=>/\* OK[^\r\n]*\r\n/.test(b.toString()));const quote=(s:string)=>'"'+s.replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'"';await this.command(`LOGIN ${quote(email)} ${quote(password)}`); }
  close() { this.wire.close(); }
}
export async function testGmail(email:string,password:string,srv: MailServer = {}) {
  try { const smtp=await smtpLogin(email,password,srv);smtp.close(); } catch(e) { throw new Error(`SMTP: ${e instanceof Error?e.message:e}`); }
  const imap=new Imap(srv);try{await imap.login(email,password);await imap.command('SELECT INBOX');}finally{imap.close();}
}
export async function readGmail(email:string,password:string,lastUid:number,validity:string|null,srv: MailServer = {}) {
  const imap=new Imap(srv);try { await imap.login(email,password);const selected=(await imap.command('SELECT INBOX')).toString();const currentValidity=/UIDVALIDITY (\d+)/.exec(selected)?.[1]??'';
    const start=currentValidity!==validity?0:lastUid;
    const search=(await imap.command(`UID SEARCH ${start ? `UID ${start+1}:*` : 'SINCE '+new Date(Date.now()-7*86400000).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}).replace(/ /g,'-')}`)).toString();
    const uids=(/\* SEARCH([^\r\n]*)/.exec(search)?.[1]??'').trim().split(/\s+/).map(Number).filter(n=>n>start).sort((a,b)=>a-b).slice(0,20);
    const messages=[];
    for(const uid of uids){const raw=await imap.command(`UID FETCH ${uid} (BODY.PEEK[]<0.200000>)`);const match=/\{(\d+)\}\r\n/.exec(raw.toString('latin1'));if(!match||match.index===undefined)continue;const offset=match.index+match[0].length; const source=raw.subarray(offset,offset+Number(match[1]));const parsed=await PostalMime.parse(new Uint8Array(source));messages.push({uid,parsed});}
    return {messages,uid:uids.at(-1)??start,validity:currentValidity};
  }finally{imap.close();}
}

const quoteImap = (s: string) => '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
const uidsFrom = (raw: Buffer) => (/\* SEARCH([^\r\n]*)/.exec(raw.toString())?.[1] ?? '').trim().split(/\s+/).filter(Boolean);

/**
 * Warm-up housekeeping for one inbox: finds the given warm-up emails, moves any that
 * landed in Spam back to the Inbox, and marks them read + important (positive signals).
 * Returns where each message was found.
 */
export async function warmupMaintain(email: string, password: string, messageIds: string[], srv: MailServer = {}) {
  const found: Record<string, 'inbox' | 'spam'> = {};
  if (!messageIds.length) return found;
  const imap = new Imap(srv);
  try {
    await imap.login(email, password);
    const list = (await imap.command('LIST "" "*"')).toString();
    const junk = [...list.matchAll(/\* LIST \(([^)]*)\) "[^"]*" ("?)(.+?)\2\r?$/gm)].find(m => /\\Junk/i.test(m[1] ?? ''))?.[3];
    if (junk) {
      await imap.command(`SELECT ${quoteImap(junk)}`);
      for (const id of messageIds) {
        const uids = uidsFrom(await imap.command(`UID SEARCH HEADER Message-ID ${quoteImap(id)}`));
        if (uids.length) { await imap.command(`UID MOVE ${uids.join(',')} INBOX`); found[id] = 'spam'; }
      }
    }
    await imap.command('SELECT INBOX');
    for (const id of messageIds) {
      const uids = uidsFrom(await imap.command(`UID SEARCH HEADER Message-ID ${quoteImap(id)}`));
      if (!uids.length) continue;
      found[id] ??= 'inbox';
      await imap.command(`UID STORE ${uids.join(',')} +FLAGS (\\Seen)`);
      await imap.command(`UID STORE ${uids.join(',')} +X-GM-LABELS (\\Important)`).catch(() => undefined);
    }
    return found;
  } finally { imap.close(); }
}

/* ---------------- Full mailbox history (Mailbox page) ---------------- */

export type FetchedMail = { uid: number; seen: boolean; thread: string | undefined; internalDate: string | undefined; source: Buffer };

/** Splits a multi-message UID FETCH response into one entry per message (works on raw bytes, so attachments/encodings are untouched). */
export function parseFetchResponse(raw: Buffer): FetchedMail[] {
  const text = raw.toString('latin1'); // 1 char per byte, so string indexes == byte offsets
  const out: FetchedMail[] = [];
  const head = /\* \d+ FETCH \(/g;
  let m: RegExpExecArray | null;
  while ((m = head.exec(text))) {
    const start = m.index + m[0].length;
    const literal = /\{(\d+)\}\r\n/g; literal.lastIndex = start;
    const lit = literal.exec(text);
    const nextHead = text.indexOf('* ', start);
    if (!lit || (nextHead !== -1 && nextHead < lit.index && /^\* \d+ FETCH/.test(text.slice(nextHead, nextHead + 30)))) continue; // a FETCH without a body
    const bodyStart = lit.index + lit[0].length, length = Number(lit[1]);
    const lineEnd = text.indexOf('\r\n', bodyStart + length);
    const meta = text.slice(start, lit.index) + ' ' + text.slice(bodyStart + length, lineEnd === -1 ? undefined : lineEnd);
    const uid = Number(/UID (\d+)/.exec(meta)?.[1]);
    if (uid) out.push({ uid, seen: /FLAGS \([^)]*\\Seen/i.test(meta), thread: /X-GM-THRID (\d+)/.exec(meta)?.[1], internalDate: /INTERNALDATE "([^"]+)"/.exec(meta)?.[1], source: raw.subarray(bodyStart, bodyStart + length) });
    head.lastIndex = lineEnd === -1 ? bodyStart + length : lineEnd;
  }
  return out;
}

/** One logged-in IMAP session for reading a mailbox's history: folders, UIDs and messages. */
export async function openMailbox(email: string, password: string, srv: MailServer = {}) {
  const imap = new Imap(srv);
  await imap.login(email, password);
  const caps = (await imap.command('CAPABILITY')).toString();
  const gmail = /X-GM-EXT-1/i.test(caps);
  // Big responses: only look at the tail for the tagged completion line (fast on large fetches).
  const big = async (command: string) => {
    const tag = `B${++imap.tag}`;
    imap.wire.write(`${tag} ${command}`);
    const done = new RegExp(`(?:^|\\r\\n)${tag} (OK|NO|BAD)[^\\r\\n]*\\r\\n$`);
    const response = await imap.wire.read(b => done.test(b.subarray(Math.max(0, b.length - 400)).toString('latin1')), 30000); // big folders and slow servers get more time
    if (!new RegExp(`${tag} OK[^\\r\\n]*\\r\\n$`).test(response.subarray(Math.max(0, response.length - 400)).toString('latin1'))) throw new Error('The mail server refused to read this folder.');
    return response;
  };
  return {
    gmail,
    async sentFolder() {
      const list = (await imap.command('LIST "" "*"')).toString();
      const rows = [...list.matchAll(/\* LIST \(([^)]*)\) (?:"[^"]*"|NIL) ("?)(.+?)\2\r?$/gm)];
      return rows.find(r => /\\Sent/i.test(r[1] ?? ''))?.[3] ?? rows.find(r => /^(sent|sent items|sent mail|sent messages|inbox\.sent)$/i.test(r[3] ?? ''))?.[3] ?? null;
    },
    async select(folder: string) {
      const r = (await imap.command(`EXAMINE ${quoteImap(folder)}`)).toString(); // read-only: never changes flags
      return { validity: /UIDVALIDITY (\d+)/.exec(r)?.[1] ?? '', exists: Number(/\* (\d+) EXISTS/.exec(r)?.[1] ?? 0) };
    },
    async uids(range?: string) {
      const r = await big(`UID SEARCH ${range ? `UID ${range}` : 'ALL'}`);
      return (/\* SEARCH([^\r\n]*)/.exec(r.toString('latin1'))?.[1] ?? '').trim().split(/\s+/).filter(Boolean).map(Number).filter(n => n > 0);
    },
    async fetch(uids: number[], maxBytes = 40000) {
      if (!uids.length) return [];
      const items = `UID FLAGS INTERNALDATE${gmail ? ' X-GM-THRID' : ''} BODY.PEEK[]<0.${maxBytes}>`;
      return parseFetchResponse(await big(`UID FETCH ${uids.join(',')} (${items})`));
    },
    async parse(source: Buffer) { return PostalMime.parse(new Uint8Array(source)); },
    /** Moves messages to the account's Trash (Gmail deletes them for good after 30 days). Returns how many were moved. */
    async trash(folder: string, uids: number[]) {
      if (!uids.length) return 0;
      const list = (await imap.command('LIST "" "*"')).toString();
      const rows = [...list.matchAll(/\* LIST \(([^)]*)\) (?:"[^"]*"|NIL) ("?)(.+?)\2\r?$/gm)];
      const trashName = rows.find(r => /\\Trash/i.test(r[1] ?? ''))?.[3] ?? rows.find(r => /^(\[gmail\]\/trash|\[google mail\]\/bin|trash|deleted items|deleted messages|inbox\.trash)$/i.test(r[3] ?? ''))?.[3];
      await imap.command(`SELECT ${quoteImap(folder)}`);
      for (let i = 0; i < uids.length; i += 200) {
        const set = uids.slice(i, i + 200).join(',');
        if (trashName && /\bMOVE\b/i.test(caps)) await imap.command(`UID MOVE ${set} ${quoteImap(trashName)}`);
        else {
          if (trashName) await imap.command(`UID COPY ${set} ${quoteImap(trashName)}`);
          await imap.command(`UID STORE ${set} +FLAGS.SILENT (\\Deleted)`);
          await imap.command(`UID EXPUNGE ${set}`).catch(() => imap.command('EXPUNGE'));
        }
      }
      return uids.length;
    },
    close() { imap.close(); },
  };
}
export type MailboxSession = Awaited<ReturnType<typeof openMailbox>>;
