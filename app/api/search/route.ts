import { privateJson } from '@/lib/private-json'
import { supabaseConfig } from '@/lib/config'
import { currentPortalSession } from '@/lib/supabase'
import { crmAccess } from '@/modules/crm/access'
import { getGoogleReportAccess } from '@/modules/google/server'
import { entityResultPath, featureSearchResults, searchCursor, searchRequest, type SearchPage, type SearchRequest, type SearchResult } from '@/modules/search/contracts'
import { platformNavigationRole, requireWorkspace } from '@/modules/workspace/session'

const headers = { 'Cache-Control':'private, no-store' }

function failure(status:number,message:string) {
  return Response.json({error:message},{status,headers})
}

async function entityPage(ctx:Awaited<ReturnType<typeof requireWorkspace>>,input:SearchRequest,request:Request) {
  const signal=AbortSignal.any([request.signal,AbortSignal.timeout(5000)])
  const args={wid:ctx.workspace.id,query_text:input.term,search_kind:input.kind,result_limit:input.limit+1}
  const anchor=typeof input.after==='object' ? input.after : null
  const result=await ctx.db.rpc('portal_search_page',{...args,
    after_rank:anchor?.rank??null,after_title:anchor?.title??null,
    after_kind:anchor?.kind??null,after_id:anchor?.id??null,
  }).abortSignal(signal)
  // Never downgrade on permission failures, timeouts or a mid-page schema change.
  if (result.error?.code==='PGRST202' && !anchor && !signal.aborted) {
    const offset=typeof input.after==='number' ? input.after : 0
    const legacy=await ctx.db.rpc('portal_search_entities',{...args,result_offset:offset}).abortSignal(signal)
    return {...legacy,offset}
  }
  return {...result,offset:null}
}

export async function GET(request:Request) {
  const input = searchRequest(new URL(request.url).searchParams)
  if (!input) return failure(400,'Check the search query.')
  if (!supabaseConfig()) return failure(503,'Search is temporarily unavailable.')
  const session = await currentPortalSession()
  if (!session || session.approval!=='approved') return failure(401,'Sign in with an approved account to search.')
  const workspace = input.workspace
  const ctx = workspace ? await requireWorkspace(workspace,session) : null
  const hasEntities = !!ctx && input.term.length>=2 && input.kind!=='feature'
  const visibleFeatures = !input.after && (input.kind==='all' || input.kind==='feature')
  const [platform,google,entities,crm] = await Promise.all([
    visibleFeatures ? ctx ? (ctx.platformAdmin ? 'super-admin' as const : null) : platformNavigationRole(session) : null,
    visibleFeatures && ctx ? getGoogleReportAccess(ctx) : false,
    hasEntities && ctx ? entityPage(ctx,input,request) : null,
    visibleFeatures && ctx ? crmAccess(ctx) : null,
  ])
  if (typeof input.after==='number' && entities?.offset===null && !entities.error)
    return failure(400,'Search changed. Start a new search.')
  const features = visibleFeatures ? featureSearchResults(input.term,ctx ? {
    workspace:ctx.workspace.id,role:ctx.role,features:ctx.features,googleReports:google,crm:crm?.pages,
  } : undefined,platform).slice(0,hasEntities ? input.limit-1 : input.limit) : []
  if (entities?.error && !features.length) return failure(503,'Search could not load matching records.')
  const remaining = Math.max(0,input.limit-features.length)
  const rows = (entities?.data ?? []).slice(0,remaining).flatMap((row):SearchResult[]=>{
    const kind = row.entity_kind
    if (!workspace || (kind!=='task' && kind!=='client' && kind!=='project')) return []
    return [{ kind,id:row.entity_id,title:row.title,href:entityResultPath(workspace,kind,row.entity_id) }]
  })
  const page: SearchPage = {
    results:[...features,...rows],
    ...(entities?.error ? {partial:true} : {}),
  }
  if (entities?.data && entities.data.length>remaining) {
    if (entities.offset===null) {
      const last=entities.data[remaining-1]
      page.nextCursor=searchCursor(input,{rank:last.match_rank,title:last.title,kind:last.entity_kind,id:last.entity_id})
    } else page.nextCursor=searchCursor(input,entities.offset+remaining)
  }
  return privateJson(page)
}
