import { z } from 'zod'
import { appOrigin, supabaseConfig } from '@/lib/config'
import { database } from '@/lib/supabase'
import { notificationAreas } from '@/modules/notifications/contracts'

const eventId = z.string().regex(/^[1-9][0-9]{0,18}$/)
  .refine(value=>value.length<19 || value<='9223372036854775807')
const inbox = z.object({unread:z.number().int().min(0).max(100),items:z.array(z.object({
  id:eventId,when:z.iso.datetime({offset:true}),workspace:z.uuid().nullable(),workspaceName:z.string().nullable(),
  area:z.enum(notificationAreas),action:z.string().regex(/^[a-z_]{1,24}$/),read:z.boolean(),task:z.string().nullable(),
  invited:z.boolean(),personal:z.boolean(),staffView:z.boolean(),topics:z.array(z.string().max(80)).max(60).nullish(),
})).max(21)})
const headers = {'Cache-Control':'private, no-store'}

function failure(status:number) {
  return Response.json({error:status===400?'Invalid notification request.':status===401?'Sign in to see notifications.':
    status===403?'Request not allowed.':'Notifications are temporarily unavailable.'},{status,headers})
}

export async function GET(request:Request) {
  const query = new URL(request.url).searchParams
  const before = eventId.nullable().safeParse(query.get('before'))
  const mode = query.get('view') ?? 'count'
  if (!before.success || !['count','inbox'].includes(mode) || (before.data && mode!=='inbox')) return failure(400)
  if (!supabaseConfig()) return failure(503)
  const db = await database()
  const {data,error,status} = await db.rpc('portal_notification_inbox',{include_items:mode==='inbox',before_event:before.data})
    .abortSignal(AbortSignal.any([request.signal,AbortSignal.timeout(8000)]))
  if (error) return failure(status===401 || error.code==='42501' ? 401 : 503)
  const result = inbox.safeParse(data)
  if (!result.success) return failure(503)
  const {items,unread} = result.data
  return Response.json({unread,items:items.slice(0,20),next:items.length===21?items[19].id:null},{headers})
}

export async function POST(request:Request) {
  const url = new URL(request.url)
  const origin = request.headers.get('origin')
  if (!origin || ![url.origin,appOrigin(process.env.APP_URL)].includes(origin)) return failure(403)
  const target = eventId.nullable().safeParse(url.searchParams.get('id'))
  const through = eventId.nullable().safeParse(url.searchParams.get('through'))
  if (!target.success || !through.success || Boolean(target.data)===Boolean(through.data)) return failure(400)
  if (!supabaseConfig()) return failure(503)
  const db = await database()
  const {error,status} = await db.rpc('mark_portal_notification_read',{target:target.data,through_event:through.data})
    .abortSignal(AbortSignal.any([request.signal,AbortSignal.timeout(8000)]))
  if (error) return failure(status===401 || error.code==='42501' ? 401 : 503)
  return new Response(null,{status:204,headers})
}
