import { z } from 'zod'
import { googleSources } from '@/modules/google/contracts'
import { googleReportCsv } from '@/modules/google/report-csv'
import { reportPeriod } from '@/modules/google/report-presentation'
import { getGoogleReport } from '@/modules/google/server'
import { requireWorkspaceFeature } from '@/modules/workspace/session'
import { portalWallTime } from '@/lib/portal-time'

const query = z.object({
  workspace:z.uuid(), client:z.uuid(), mapping:z.uuid(), source:z.enum(googleSources),
  from:z.iso.date(), to:z.iso.date(),
})
const headers = {'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}

export async function GET(request: Request) {
  const parsed = query.safeParse(Object.fromEntries(new URL(request.url).searchParams))
  if (!parsed.success) return new Response(null,{status:400,headers})
  const {workspace,client,mapping,source,from,to} = parsed.data
  if (reportPeriod(from,to,portalWallTime(new Date()).day).invalid) return new Response(null,{status:400,headers})
  const ctx = await requireWorkspaceFeature(workspace,'google_reports','full')
  try {
    const report = await getGoogleReport(ctx,{clientId:client,mappingId:mapping,source,from,to})
    const csv = report && googleReportCsv(report)
    if (!csv) return new Response(null,{status:404,headers})
    return new Response(csv,{headers:{
      ...headers,'Content-Type':'text/csv; charset=utf-8',
      'Content-Disposition':`attachment; filename="google-${source}-${from}-${to}.csv"`,
    }})
  } catch {
    return new Response(null,{status:503,headers})
  }
}
