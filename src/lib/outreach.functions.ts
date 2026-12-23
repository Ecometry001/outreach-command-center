import { createServerFn } from '@tanstack/react-start';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { z } from 'zod';
import { inboxSchema,contactSchema,campaignSchema } from './outreach.schemas';

/** Each part loads on its own: one slow query is tried again, then reported, and never locks the person out of the workspace. */
export const getWorkspace=createServerFn({method:'GET'}).middleware([requireSupabaseAuth]).handler(async({context})=>{
  const db=context.supabase;
  const missing:string[]=[];
  const part=async<T,>(name:string,load:()=>PromiseLike<{data:T;error:{message:string}|null}>):Promise<T|null>=>{
    let message='';
    for(let i=0;i<2;i++){try{const r=await load();if(!r.error)return r.data;message=r.error.message;}catch(e){message=e instanceof Error?e.message:String(e);}}
    console.error(`[workspace] ${name}: ${message}`);missing.push(name);return null;
  };
  const own=async(fn:'message_totals'|'workspace_counts')=>{const {supabaseAdmin}=await import('@/integrations/supabase/client.server');return (supabaseAdmin as unknown as import('@supabase/supabase-js').SupabaseClient).rpc(fn,{p_user:context.userId});};
  const [counted,messages,inboxes,lists,contacts,campaigns,replies,sent,warmup]=await Promise.all([
    part('totals',()=>own('workspace_counts')),
    part('analytics',()=>own('message_totals')),
    part('inboxes',()=>db.from('inboxes').select('*').order('created_at',{ascending:false}).limit(200)),
    part('lists',()=>db.from('contact_lists').select('*').order('created_at',{ascending:false}).limit(200)),
    part('contacts',()=>db.from('contacts').select('*').order('created_at',{ascending:false}).limit(200)),
    part('campaigns',()=>db.from('campaigns').select('*,campaign_steps(*),campaign_lists(list_id),campaign_inboxes(inbox_id)').order('created_at',{ascending:false}).limit(200)),
    part('replies',()=>db.from('replies').select('*').order('received_at',{ascending:false}).limit(150)),
    part('sent emails',()=>db.from('sent_emails').select('id,inbox_id,campaign_id,contact_id,recipient,subject,sent_at').order('sent_at',{ascending:false}).limit(300)),
    part('warm-up',()=>(db as unknown as import('@supabase/supabase-js').SupabaseClient).from('warmup_emails').select('from_inbox,to_inbox,landed,is_reply,sent_at').gte('sent_at',new Date(Date.now()-7*86400000).toISOString()).limit(5000)),
  ]);
  if(missing.length===9)throw new Error('Your workspace could not be reached. Please try again in a moment.');
  const n=counted as WorkspaceCounts|null;
  return {missing,stats:{unread:n?.unread??0,contacts:n?.contacts??0,active_campaigns:n?.active_campaigns??0} as Record<string,number>,sentToday:n?.sent_today??{},messages:messages as MessageTotals|null,inboxes:inboxes??[],
    lists:(lists??[]).map(l=>({...l,contacts:[{count:n?.lists[l.id]??0}]})),contacts:contacts??[],
    campaigns:(campaigns??[]).map(c=>({...c,sent_emails:[{count:n?.campaigns[c.id]?.sent??0}],replies:[{count:n?.campaigns[c.id]?.replies??0}]})),
    replies:replies??[],sent:sent??[],warmup:(warmup??[]) as {from_inbox:string;to_inbox:string;landed:string|null;is_reply:boolean;sent_at:string}[]};
});
export type WorkspaceCounts={unread:number;contacts:number;active_campaigns:number;lists:Record<string,number>;campaigns:Record<string,{sent:number;replies:number}>;sent_today:Record<string,number>};
export type MessageTotals={periods:Record<'1'|'7'|'30',{sent:number;followups:number;replies:number}>;days:{date:string;sent:number;followups:number;replies:number}[]};
export type Workspace=Awaited<ReturnType<typeof getWorkspace>>;
export const saveInbox=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(d=>inboxSchema.parse(d)).handler(async({data,context})=>{
  const owned=await context.supabase.rpc('is_workspace_owner');if(owned.data!==true)throw new Error('Only the workspace owner can add inboxes.');
  const db=(await import('@/integrations/supabase/client.server')).supabaseAdmin as unknown as import('@supabase/supabase-js').SupabaseClient;
  const {app_password,id,...fields}=data;
  if(!id&&!app_password)throw new Error('Enter your Google App Password.');
  if(id){const old=await context.supabase.from('inboxes').select('id').eq('id',id).single();if(old.error)throw new Error('Inbox not found.');}
  const result=id?await db.from('inboxes').update({...fields,...(app_password?{status:'untested',error_message:null}:{})}).eq('id',id).eq('user_id',context.userId).select('id').single():await db.from('inboxes').insert({...fields,user_id:context.userId}).select('id').single();
  if(result.error)throw new Error(result.error.code==='23505'?'This Gmail inbox is already added.':result.error.message);
  if(app_password){const secret=await db.from('inbox_secrets').upsert({inbox_id:result.data.id,user_id:context.userId,app_password});if(secret.error){if(!id)await db.from('inboxes').delete().eq('id',result.data.id);throw new Error('Your password could not be saved. Please try again.');}}
  return {id:result.data.id};
});
export const testInbox=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(d=>z.object({id:z.string().uuid()}).parse(d)).handler(async({data,context})=>{
  const inbox=await context.supabase.from('inboxes').select('*').eq('id',data.id).single();if(inbox.error)throw new Error('Inbox not found.');
  const {supabaseAdmin:db}=await import('@/integrations/supabase/client.server');const secret=await db.from('inbox_secrets').select('app_password').eq('inbox_id',data.id).eq('user_id',context.userId).single();if(secret.error)throw new Error('Save a Google App Password first.');
  const {testGmail,mailError}=await import('./mail.server');
  let message:string|null=null;try{await testGmail(inbox.data.email,secret.data.app_password,inbox.data as never);}catch(error){message=mailError(error);}
  const updated=await context.supabase.from('inboxes').update({status:message?'error':'connected',error_message:message}).eq('id',data.id);if(updated.error)throw new Error(updated.error.message);
  return {connected:!message,message:message??'SMTP and IMAP connected successfully.'};
});
export const saveList=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(d=>z.object({name:z.string().trim().min(1).max(160)}).parse(d)).handler(async({data,context})=>{const result=await context.supabase.from('contact_lists').insert({...data,user_id:context.userId}).select('id').single();if(result.error)throw new Error(result.error.message);return result.data;});
export const addContacts=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(d=>z.object({list_id:z.string().uuid(),contacts:z.array(contactSchema).min(1).max(1000)}).parse(d)).handler(async({data,context})=>{const list=await context.supabase.from('contact_lists').select('id').eq('id',data.list_id).single();if(list.error)throw new Error('List not found.');const unique=[...new Map(data.contacts.map(c=>[c.email,c])).values()];const result=await context.supabase.from('contacts').upsert(unique.map(c=>({...c,list_id:data.list_id,user_id:context.userId})),{onConflict:'list_id,email',ignoreDuplicates:true}).select('id');if(result.error)throw new Error(result.error.message);return {added:result.data.length,duplicates:data.contacts.length-result.data.length};});
export const saveCampaign=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(d=>campaignSchema.parse(d)).handler(async({data,context})=>{
  const {saveCampaignTransaction}=await import('./outreach.server');return saveCampaignTransaction(context.supabase,context.userId,data);
});
export const campaignState=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(d=>z.object({id:z.string().uuid(),state:z.enum(['active','paused'])}).parse(d)).handler(async({data,context})=>{const {changeCampaignState}=await import('./outreach.server');return changeCampaignState(context.supabase,context.userId,data.id,data.state);});
export const updateRecord=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(d=>z.discriminatedUnion('kind',[z.object({kind:z.literal('inbox'),id:z.string().uuid(),active:z.boolean()}),z.object({kind:z.literal('reply'),id:z.string().uuid(),label:z.enum(['interested','not interested','follow up later']).nullable(),unread:z.boolean()}),z.object({kind:z.literal('contact'),id:z.string().uuid(),status:z.enum(['active','replied','bounced','unsubscribed','invalid'])})]).parse(d)).handler(async({data,context})=>{
  const db=context.supabase;
  const result=data.kind==='inbox'?await (db as unknown as import('@supabase/supabase-js').SupabaseClient).from('inboxes').update({active:data.active,...(data.active?{paused_reason:null}:{})}).eq('id',data.id):data.kind==='reply'?await db.from('replies').update({label:data.label,unread:data.unread}).eq('id',data.id):await db.from('contacts').update({status:data.status}).eq('id',data.id);
  if(result.error)throw new Error(result.error.message);return {ok:true};
});
export const deleteRecord=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(d=>z.object({table:z.enum(['inboxes','contact_lists','campaigns','contacts']),id:z.string().uuid()}).parse(d)).handler(async({data,context})=>{const result=await context.supabase.from(data.table).delete().eq('id',data.id);if(result.error)throw new Error(result.error.message);return {ok:true};});
export const replyToEmail=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(d=>z.object({id:z.string().uuid(),body:z.string().trim().min(1).max(20000)}).parse(d)).handler(async({data,context})=>{const {sendOwnerReply}=await import('./outreach.server');return sendOwnerReply(context.supabase,context.userId,data.id,data.body);});

export const getThread=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(d=>z.object({id:z.string().uuid()}).parse(d)).handler(async({data,context})=>{const {loadThread}=await import('./outreach.server');return loadThread(context.supabase,data.id);});
/** Checks the signed-in account's own inboxes for replies. It never sends campaign emails: only the background engine does that. */
export const runEngineNow=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).handler(async({context})=>{
  const {checkReplies}=await import('./outreach.server');
  return {sent:[] as string[],replies:await checkReplies(15000,context.userId)};
});
export const sendTestEmail=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(d=>z.object({inbox_id:z.string().uuid(),to:z.string().trim().toLowerCase().pipe(z.email()),subject:z.string().trim().min(1).max(500).refine(s=>!/[\r\n]/.test(s)),body:z.string().trim().min(1).max(20000)}).parse(d)).handler(async({data,context})=>{
  const inbox=await context.supabase.from('inboxes').select('*').eq('id',data.inbox_id).single();if(inbox.error)throw new Error('Inbox not found.');
  const {supabaseAdmin:db}=await import('@/integrations/supabase/client.server');const secret=await db.from('inbox_secrets').select('app_password').eq('inbox_id',data.inbox_id).eq('user_id',context.userId).single();if(secret.error)throw new Error('Save a Google App Password first.');
  const {sendMail,mailError}=await import('./mail.server');const {personalize}=await import('./outreach-rules');
  const fields={first_name:'Alex',last_name:'Sample',company:'Sample Store',website:'samplestore.com',email:data.to};
  try{await sendMail(inbox.data,secret.data.app_password,{to:data.to,subject:personalize(data.subject,fields),body:personalize(data.body,fields),messageId:`<${crypto.randomUUID()}@${inbox.data.email.split('@')[1]}>`});}catch(error){throw new Error(mailError(error));}
  return {ok:true};
});
export const setWarmup=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(d=>z.object({id:z.string().uuid(),enabled:z.boolean(),max_per_day:z.coerce.number().int().min(1).max(100).optional()}).parse(d)).handler(async({data,context})=>{
  const db=context.supabase as unknown as import('@supabase/supabase-js').SupabaseClient;
  const current=await db.from('inboxes').select('warmup_started_at').eq('id',data.id).single();if(current.error)throw new Error('Inbox not found.');
  const patch:Record<string,unknown>={warmup_enabled:data.enabled};
  if(data.enabled&&!(current.data as {warmup_started_at:string|null}).warmup_started_at)patch['warmup_started_at']=new Date().toISOString();
  if(data.max_per_day)patch['warmup_max_per_day']=data.max_per_day;
  const r=await db.from('inboxes').update(patch).eq('id',data.id);if(r.error)throw new Error(r.error.message);return {ok:true};
});
export const verifyList=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(d=>z.object({list_id:z.string().uuid()}).parse(d)).handler(async({data,context})=>{const {verifyContacts}=await import('./outreach.server');return verifyContacts(context.supabase,data.list_id);});
