import { supabaseConfig } from '@/lib/config'
import { currentPortalSession } from '@/lib/supabase'
import { getGoogleReportAccess } from '@/modules/google/server'
import { entityResultPath, featureSearchResults, searchCursor, searchRequest, type SearchPage, type SearchResult } from '@/modules/search/contracts'
import { hasPlatformAccess, platformNavigationRole, requireWorkspace } from '@/modules/workspace/session'

const headers = { 'Cache-Control':'private, no-store' }

function failure(status:number,message:string) {
  return Response.json({error:message},{status,headers})
}

export async function GET(request:Request) {
  const input = searchRequest(new URL(request.url).searchParams)
  if (!input) return failure(400,'Check the search query.')
  if (!supabaseConfig()) return failure(503,'Search is temporarily unavailable.')
  const session = await currentPortalSession()
  if (!session || session.approval!=='approved') return failure(401,'Sign in with an approved account to search.')
  const workspace = input.workspace
  const ctx = workspace ? await requireWorkspace(workspace) : null
  const hasEntities = !!ctx && input.term.length>=2 && input.kind!=='feature'
  const visibleFeatures = input.kind==='all' || input.kind==='feature'
  const [platform,google,entities] = await Promise.all([
    visibleFeatures ? ctx ? hasPlatformAccess().then(granted=>granted ? 'super-admin' as const : null) : platformNavigationRole() : null,
    visibleFeatures && ctx ? getGoogleReportAccess(ctx) : false,
    hasEntities && ctx ? ctx.db.rpc('portal_search_entities',{
      wid:ctx.workspace.id,query_text:input.term,search_kind:input.kind,
      result_limit:input.limit+1,result_offset:input.offset,
    }).abortSignal(AbortSignal.timeout(5000)) : null,
  ])
  const features = visibleFeatures && input.offset===0 ? featureSearchResults(input.term,ctx ? {
    workspace:ctx.workspace.id,role:ctx.role,features:ctx.features,googleReports:google,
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
    page.nextCursor = searchCursor(input,input.offset+remaining)
  }
  return Response.json(page,{headers})
}
