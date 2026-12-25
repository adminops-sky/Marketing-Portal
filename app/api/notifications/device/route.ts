import { z } from 'zod'
import { canonicalAppOrigin, supabaseConfig } from '@/lib/config'
import { database, serviceDatabase } from '@/lib/supabase'
import { webPushConfig } from '@/modules/notifications/delivery-config'
import { pushAddress } from '@/modules/notifications/web-push'

const headers = {'Cache-Control':'private, no-store'}
const input = z.object({
  endpoint:z.string().max(2048),
  operation:z.enum(['lookup','bind','remove']),
  viewer:z.uuid().optional(),
  wakeup:z.boolean().optional(),
}).strict()

async function payload(request: Request) {
  const reader = request.body?.getReader()
  if (!reader) return null
  const buffer: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.byteLength
      if (size > 2400) {
        await reader.cancel()
        return null
      }
      buffer.push(chunk.value)
    }
    return input.safeParse(JSON.parse(Buffer.concat(buffer).toString('utf8'))).data ?? null
  } catch {
    return null
  } finally {
    reader.releaseLock()
  }
}

export async function POST(request: Request) {
  const failure = (status: number) => new Response(null,{status,headers})
  const origin = request.headers.get('origin')
  if (!origin || origin!==canonicalAppOrigin()) return failure(403)
  if (!supabaseConfig()) return failure(503)
  const body = await payload(request)
  if (!body || !pushAddress(body.endpoint)) return failure(400)
  const db = await database()
  const {data,error} = await db.auth.getClaims()
  const claims = data?.claims
  if (error || !claims || !claims.sub || !claims.session_id || claims.client_id) return failure(401)
  if ((body.operation !== 'lookup' && !body.viewer) || (body.viewer && body.viewer !== claims.sub)) return failure(403)
  if (body.operation !== 'remove' && !webPushConfig()) return failure(503)
  const service = serviceDatabase()
  if (!service) return failure(503)
  const result = await service.rpc('portal_push_device',{
    actor:claims.sub,session_key:claims.session_id,address:body.endpoint,operation:body.operation,
  })
  if (result.error) return failure(503)
  if (result.data && body.wakeup && body.operation==='lookup' && process.env.CRM_STAFF_ALERT_ACCOUNTS) {
    const target = await service.rpc('crm_staff_push_target',{actor:claims.sub,address:body.endpoint})
    if (target.data) return Response.json({active:true,crm:target.data},{headers})
  }
  return Response.json({active:result.data},{headers})
}
