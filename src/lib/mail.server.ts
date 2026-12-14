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
export function mailError(error: unknown) { const message=error instanceof Error?error.message:''; if(/535|534|authentication|invalid credentials|login failed/i.test(message))return 'Wrong app password — make sure 2-Step Verification is on, then create a new password at myaccount.google.com/apppasswords.'; return 'Could not connect to Gmail. Check that IMAP is allowed, 2-Step Verification is on, and try again.'; }
async function smtpReply(wire: Wire, expected: number) { const raw=await wire.read(b=>/^\d{3} [^\r\n]*\r\n$/m.test(b.toString())); const lines=raw.toString().trim().split('\r\n'); const last=lines.at(-1)??''; if(Number(last.slice(0,3))!==expected)throw new Error(last.slice(0,300)); }
async function smtpLogin(email: string, password: string) { const wire=new Wire('smtp.gmail.com',465);try { await smtpReply(wire,220);wire.write('EHLO outreachpro');await smtpReply(wire,250);wire.write('AUTH PLAIN '+Buffer.from(`\0${email}\0${password}`).toString('base64'));await smtpReply(wire,235);return wire; }catch(error){wire.close();throw error;} }
export async function sendMail(inbox: { email: string; sender_name: string; signature: string }, password: string, mail: {to:string;subject:string;body:string;messageId:string;inReplyTo?:string;references?:string}) {
  const wire=await smtpLogin(inbox.email,password);
  try { wire.write(`MAIL FROM:<${inbox.email}>`);await smtpReply(wire,250);wire.write(`RCPT TO:<${mail.to}>`);await smtpReply(wire,250);wire.write('DATA');await smtpReply(wire,354);
    const body=mail.body+(inbox.signature?'\n\n'+inbox.signature:'');
    const encoded=Buffer.from(body.replace(/\r?\n/g,'\r\n')).toString('base64').match(/.{1,76}/g)?.join('\r\n')??'';
    const headers=[`From: ${header(inbox.sender_name)} <${inbox.email}>`,`To: ${mail.to}`,`Subject: ${header(mail.subject)}`,`Date: ${new Date().toUTCString()}`,`Message-ID: ${cleanHeader(mail.messageId)}`,'MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64'];
    if(mail.inReplyTo)headers.push(`In-Reply-To: ${cleanHeader(mail.inReplyTo)}`);if(mail.references)headers.push(`References: ${cleanHeader(mail.references)}`);
    wire.write(headers.join('\r\n')+'\r\n\r\n'+encoded+'\r\n.');await smtpReply(wire,250);wire.write('QUIT');
  } finally { wire.close(); }
}
class Imap {
  wire: Wire; tag=0;
  constructor() { this.wire=new Wire('imap.gmail.com',993); }
  async command(command: string) { const tag=`A${++this.tag}`;this.wire.write(`${tag} ${command}`);const response=await this.wire.read(b=>new RegExp(`(?:^|\\r\\n)${tag} (?:OK|NO|BAD)[^\\r\\n]*\\r\\n`).test(b.toString())); if(!new RegExp(`${tag} OK`).test(response.toString()))throw new Error('IMAP authentication or mailbox access failed.');return response; }
  async login(email:string,password:string) { await this.wire.read(b=>/\* OK[^\r\n]*\r\n/.test(b.toString()));const quote=(s:string)=>'"'+s.replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'"';await this.command(`LOGIN ${quote(email)} ${quote(password)}`); }
  close() { this.wire.close(); }
}
export async function testGmail(email:string,password:string) { const smtp=await smtpLogin(email,password);smtp.close();const imap=new Imap();try{await imap.login(email,password);await imap.command('SELECT INBOX');}finally{imap.close();} }
export async function readGmail(email:string,password:string,lastUid:number,validity:string|null) {
  const imap=new Imap();try { await imap.login(email,password);const selected=(await imap.command('SELECT INBOX')).toString();const currentValidity=/UIDVALIDITY (\d+)/.exec(selected)?.[1]??'';
    const start=currentValidity!==validity?0:lastUid;
    const search=(await imap.command(`UID SEARCH ${start ? `UID ${start+1}:*` : 'SINCE '+new Date(Date.now()-7*86400000).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}).replace(/ /g,'-')}`)).toString();
    const uids=(/\* SEARCH([^\r\n]*)/.exec(search)?.[1]??'').trim().split(/\s+/).map(Number).filter(n=>n>start).sort((a,b)=>a-b).slice(0,20);
    const messages=[];
    for(const uid of uids){const raw=await imap.command(`UID FETCH ${uid} (BODY.PEEK[]<0.200000>)`);const match=/\{(\d+)\}\r\n/.exec(raw.toString('latin1'));if(!match||match.index===undefined)continue;const offset=match.index+match[0].length; const source=raw.subarray(offset,offset+Number(match[1]));const parsed=await PostalMime.parse(new Uint8Array(source));messages.push({uid,parsed});}
    return {messages,uid:uids.at(-1)??start,validity:currentValidity};
  }finally{imap.close();}
}
