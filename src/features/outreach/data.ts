import { queryOptions } from '@tanstack/react-query';
import { getWorkspace } from '@/lib/outreach.functions';
export const workspaceOptions=()=>queryOptions({queryKey:['workspace'],queryFn:()=>getWorkspace(),staleTime:15000});
export const pageHead=(title:string)=>({meta:[{title:`${title} · Ecomertry Outreacher Pro`},{name:'description',content:'Your private workspace for thoughtful email outreach.'},{property:'og:title',content:`${title} · Ecomertry Outreacher Pro`},{property:'og:description',content:'Your private workspace for thoughtful email outreach.'},{property:'og:type',content:'website'},{name:'twitter:card',content:'summary_large_image'}]});
