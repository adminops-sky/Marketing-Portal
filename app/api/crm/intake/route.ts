import { serviceDatabase } from '@/lib/supabase'

// For registered server-side form handlers. The sender credential binds the workspace.
export async function POST(request:Request) {
  const secret=request.headers.get('authorization')?.match(/^Bearer ([a-f0-9-]{72})$/i)?.[1]
  if (!secret) return new Response(null,{status:401})
  if (!request.headers.get('content-type')?.startsWith('application/json') || !request.body)
    return new Response(null,{status:415})
  const reader=request.body.getReader()
  const bytes=new Uint8Array(32768)
  let size=0
  let payload
  try {
    while (true) {
      const {done,value}=await reader.read()
      if (done) break
      if (size+value.length>bytes.length) {
        await reader.cancel()
        return new Response(null,{status:413})
      }
      bytes.set(value,size)
      size+=value.length
    }
    payload=JSON.parse(new TextDecoder().decode(bytes.subarray(0,size)))
    if (!payload || typeof payload!=='object' || Array.isArray(payload)) return new Response(null,{status:400})
  } catch {return new Response(null,{status:400})}
  const db=serviceDatabase()
  if (!db) return new Response(null,{status:503})
  const {data,error}=await db.rpc('crm_receive',{secret,payload})
  if (error || !data) return new Response(null,{status:error?.code==='42501'?403:
    error?.code.startsWith('22') || error?.code==='23514'?422:503})
  return Response.json({accepted:true})
}
