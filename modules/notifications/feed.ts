import { z } from 'zod'
import type { database } from '@/lib/supabase'
import { notificationAreas } from './contracts'

export const eventId = z.string().regex(/^[1-9][0-9]{0,18}$/)
  .refine(value=>value.length<19 || value<='9223372036854775807')
export const readFilters = ['all','unread','read'] as const

const response = z.object({unread:z.number().int().nonnegative(),latestUnread:eventId.nullable(),items:z.array(z.object({
  id:eventId,when:z.iso.datetime({offset:true}),workspace:z.uuid().nullable(),workspaceName:z.string().nullable(),
  area:z.enum(notificationAreas),action:z.string().regex(/^[a-z_]{1,24}$/),read:z.boolean(),task:z.string().nullable(),
  leadId:z.uuid().nullish(),interest:z.string().nullish(),
  taskId:z.uuid().nullish(),eventDay:z.iso.date().nullish(),
  report:z.uuid().nullable(),invited:z.boolean(),personal:z.boolean(),staffView:z.boolean(),
  topics:z.array(z.string().max(80)).max(60).nullish(),actor:z.string().nullish(),record:z.string().nullish(),clientId:z.uuid().nullish(),
  summary:z.array(z.object({client:z.string(),posts:z.number(),complaints:z.number(),questions:z.number(),buyers:z.number(),competitors:z.number()})).nullish(),
})).max(26)})

export type FeedQuery = {
  view:'count'|'bell'|'history'; before?:string|null; filter?:typeof readFilters[number];
  areas?:readonly typeof notificationAreas[number][]; start?:string|null; end?:string|null
}

export async function loadNotificationFeed(db:Awaited<ReturnType<typeof database>>,query:FeedQuery,signal=AbortSignal.timeout(8000)) {
  const {view,before=null,filter='all',areas,start=null,end=null}=query
  const {data,error,status}=await db.rpc('portal_notification_feed',{
    mode:view,before_event:before,read_filter:filter,area_filter:areas?.join(',') ?? null,start_at:start,end_at:end,
  }).abortSignal(signal)
  if (error) return {page:null,status:status===401?401:status===403 || error.code==='42501'?403:503}
  const result=response.safeParse(data)
  if (!result.success) return {page:null,status:503}
  const {items,...counts}=result.data
  const shown=items.slice(0,25)
  // A complaint alerts everyone who works for the client, also people who may not open the posts.
  const alerted=new Set(shown.flatMap(({area,action,workspace})=>workspace && area==='client' && ['complaint','emergency'].includes(action) ? [workspace] : []))
  const open=new Set<string|null>()
  await Promise.all([...alerted].map(async wid=>{
    const {data:sections}=await db.rpc('workspace_feature_access',{wid}).abortSignal(signal)
    if (sections?.some(({feature,allowed})=>feature==='listening' && allowed)) open.add(wid)
  }))
  return {page:{...counts,items:shown.map(item=>open.has(item.workspace) ? {...item,listening:true} : item),next:items.length>25?items[24].id:null},status:200}
}
