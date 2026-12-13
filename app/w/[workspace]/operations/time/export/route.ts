import { rateLimited } from '@/lib/http-errors'
import { csvRow } from '@/modules/workspace/csv'
import { loadDurationReport, taskTimeDashboard } from '@/modules/workspace/duration-reports'
import { requireWorkspaceFeature } from '@/modules/workspace/session'
import { timeDashboard } from '@/modules/workspace/time-management'

const limit = 5000
const privateHeaders = { 'Cache-Control':'private, no-store' }

export async function GET(request:Request,{params}:{params:Promise<{workspace:string}>}) {
  const { workspace } = await params
  const ctx = await requireWorkspaceFeature(workspace,'time')
  const query = Object.fromEntries(new URL(request.url).searchParams)
  if (query.report==='tasks' && !ctx.features.includes('tasks')) return new Response(null,{status:404,headers:privateHeaders})
  const report = loadDurationReport(ctx,query,limit)
  if (!report) return new Response('Check the duration filters.',{status:400,headers:privateHeaders})
  const budget = await ctx.db.rpc('take_workspace_budget',{wid:workspace,operation_name:'export'})
  if (budget.error) return new Response('Export unavailable.',{status:503,headers:privateHeaders})
  if (!budget.data) return rateLimited()

  const result = await report
  if (result.error) return new Response('Export unavailable.',{status:503,headers:privateHeaders})
  let csv:string
  if (query.report==='tasks') {
    const parsed = taskTimeDashboard.safeParse(result.data)
    if (!parsed.success) return new Response('Export unavailable.',{status:503,headers:privateHeaders})
    if (parsed.data.summary.tasks>limit) return new Response('Narrow the filters and export again.',{status:422,headers:privateHeaders})
    csv=csvRow(['Task','Entries','Logged seconds','Approved seconds'])+
      parsed.data.rows.map(row=>csvRow([row.title,row.entries,row.seconds,row.approvedSeconds])).join('')
  } else {
    const parsed = timeDashboard.safeParse(result.data)
    if (!parsed.success) return new Response('Export unavailable.',{status:503,headers:privateHeaders})
    if ((parsed.data.summary?.entries ?? 0)>limit) return new Response('Narrow the filters and export again.',{status:422,headers:privateHeaders})
    csv=csvRow(['Work','Person','Started','Ended','Seconds','Review status'])+
      parsed.data.rows.map(row=>csvRow([row.title,row.person ?? '',row.startedAt,row.endedAt,row.seconds,row.status])).join('')
  }
  return new Response(csv,{headers:{
    ...privateHeaders,'Content-Type':'text/csv; charset=utf-8',
    'Content-Disposition':'attachment; filename="portal-time.csv"','X-Content-Type-Options':'nosniff',
  }})
}
