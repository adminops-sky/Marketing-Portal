import { privateJson } from '@/lib/private-json'
import { z } from 'zod'
import { supabaseConfig } from '@/lib/config'
import { currentPortalSession } from '@/lib/supabase'

const headers={'Cache-Control':'private, no-store'}

export async function GET(request:Request) {
  const query=new URL(request.url).searchParams
  const term=(query.get('q')??'').trim()
  const cursor=z.uuid().nullable().safeParse(query.get('after'))
  if (!cursor.success || term.length>100 || query.getAll('q').length>1 || query.getAll('after').length>1)
    return new Response(null,{status:400,headers})
  if (!supabaseConfig()) return new Response(null,{status:503,headers})
  const session=await currentPortalSession()
  if (!session || session.approval!=='approved') return new Response(null,{status:401,headers})
  // The RPC filters every page by current invitation authority, including the cursor.
  const {data,error}=await session.db.rpc('search_invitation_workspaces',{term,after_id:cursor.data})
    .abortSignal(AbortSignal.any([request.signal,AbortSignal.timeout(5000)]))
  if (error) return new Response(null,{status:503,headers})
  return privateJson(data)
}
