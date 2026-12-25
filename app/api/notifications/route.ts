import { privateJson } from '@/lib/private-json'
import { z } from 'zod'
import { canonicalAppOrigin, supabaseConfig } from '@/lib/config'
import { database } from '@/lib/supabase'
import { eventId, loadNotificationFeed } from '@/modules/notifications/feed'

const headers = {'Cache-Control':'private, no-store'}

function failure(status:number) {
  return Response.json({error:status===400?'Invalid notification request.':status===401?'Sign in to see notifications.':
    status===403?'Request not allowed.':status===404?'This notification is no longer available.':
    'Notifications are temporarily unavailable.'},{status,headers})
}

export async function GET(request:Request) {
  const query=new URL(request.url).searchParams
  if (['before','view'].some(key=>query.getAll(key).length>1)) return failure(400)
  const before=eventId.nullable().safeParse(query.get('before'))
  const view=z.enum(['count','bell','history','inbox']).safeParse(query.get('view') ?? 'count')
  if (!before.success || !view.success || (before.data && !['history','inbox'].includes(view.data))) return failure(400)
  if (!supabaseConfig()) return failure(503)
  const db=await database()
  const {data:auth,error:authError}=await db.auth.getClaims()
  if (authError && (authError.status===0 || (authError.status ?? 0)>=500)) return failure(503)
  if (authError || !auth?.claims.sub)
    return view.data==='count' ? new Response(null,{status:204,headers}) : failure(401)
  const result=await loadNotificationFeed(db,{view:view.data==='inbox'?'history':view.data,before:before.data},
    AbortSignal.any([request.signal,AbortSignal.timeout(8000)]))
  if (view.data==='count' && result.status===401) return new Response(null,{status:204,headers})
  return result.page ? privateJson(result.page) : failure(result.status)
}

export async function POST(request:Request) {
  const url=new URL(request.url)
  const origin=request.headers.get('origin')
  if (!origin || origin!==canonicalAppOrigin()) return failure(403)
  if (['id','through','state'].some(key=>url.searchParams.getAll(key).length>1)) return failure(400)
  const target=eventId.nullable().safeParse(url.searchParams.get('id'))
  const through=eventId.nullable().safeParse(url.searchParams.get('through'))
  const state=z.enum(['read','unread']).safeParse(url.searchParams.get('state') ?? 'read')
  if (!target.success || !through.success || !state.success || Boolean(target.data)===Boolean(through.data)
    || (through.data && state.data==='unread')) return failure(400)
  if (!supabaseConfig()) return failure(503)
  const db=await database()
  const {data:auth,error:authError}=await db.auth.getClaims()
  if (authError || !auth?.claims.sub) return failure(401)
  const {error,status}=await db.rpc('set_portal_notification_state',{
    target:target.data,through_event:through.data,mark_read:state.data==='read',
  }).abortSignal(AbortSignal.any([request.signal,AbortSignal.timeout(8000)]))
  if (error) return failure(status===401 || error.code==='42501'?401:error.code==='P0002'?404:503)
  return new Response(null,{status:204,headers})
}
