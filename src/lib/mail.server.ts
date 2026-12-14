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
  async read(done: (buffer: Buffer) => boolean) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try { return await new Promise<Buffer>((resolve,reject) => { const check=()=>{if(this.failure)reject(this.failure);else if(done(this.buffer)){const result=this.buffer;this.buffer=Buffer.alloc(0);resolve(result);}}; this.wake=check;timer=setTimeout(()=>{this.fail(new Error('Gmail did not respond in time. Try testing again.'));},12000); check(); }); } finally { if(timer)clearTimeout(timer);this.wake=null; }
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
export function mailError(error: unknown) { const message=error instanceof Error?error.message:''; if(/535|534|authentication|invalid credentials|login failed/i.test(message))return 'Wrong password — for Gmail/Google Workspace use an App Password (2-Step Verification on, then myaccount.google.com/apppasswords). Other providers may also need an app password.'; if(/^5\d\d/.test(message))return 'The mail server refused this email: '+message.slice(0,160); return 'Could not connect to the mail server. Check the server settings, that IMAP is enabled, and try again.'; }
async function smtpReply(wire: Wire, expected: number) { const raw=await wire.read(b=>/^\d{3} [^\r\n]*\r\n$/m.test(b.toString())); const lines=raw.toString().trim().split('\r\n'); const last=lines.at(-1)??''; if(Number(last.slice(0,3))!==expected)throw new Error(last.slice(0,300)); }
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
  async command(command: string) { const tag=`A${++this.tag}`;this.wire.write(`${tag} ${command}`);const response=await this.wire.read(b=>new RegExp(`(?:^|\\r\\n)${tag} (?:OK|NO|BAD)[^\\r\\n]*\\r\\n`).test(b.toString())); if(!new RegExp(`${tag} OK`).test(response.toString()))throw new Error('IMAP authentication or mailbox access failed.');return response; }
  async login(email:string,password:string) { await this.wire.read(b=>/\* OK[^\r\n]*\r\n/.test(b.toString()));const quote=(s:string)=>'"'+s.replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'"';await this.command(`LOGIN ${quote(email)} ${quote(password)}`); }
  close() { this.wire.close(); }
}
export async function testGmail(email:string,password:string,srv: MailServer = {}) { const smtp=await smtpLogin(email,password,srv);smtp.close();const imap=new Imap(srv);try{await imap.login(email,password);await imap.command('SELECT INBOX');}finally{imap.close();} }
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
