import { notFound } from 'next/navigation'
import { z } from 'zod'
import { rateLimited } from '@/lib/http-errors'
import { formatPortalTime } from '@/lib/portal-time'
import { reportExportRoles } from '@/modules/workspace/contracts'
import { csvRow } from '@/modules/workspace/csv'
import { requireWorkspaceFeature } from '@/modules/workspace/session'

import { reportSnapshot, reportWindow } from '@/modules/listening/report-snapshot'

export async function GET(_request: Request, { params }: { params: Promise<{ workspace: string; report: string }> }) {
  const { workspace, report } = await params
  if (!z.uuid().safeParse(report).success) notFound()
  const { db, role } = await requireWorkspaceFeature(workspace,'reports')
  if (!reportExportRoles.includes(role)) return new Response('Export permission required', { status: 403 })
  const budget = await db.rpc('take_workspace_budget',{wid:workspace,operation_name:'export'})
  if (budget.error) return new Response('Export unavailable',{status:503})
  if (!budget.data) return rateLimited()
  const { data, error } = await db.from('reports').select('title,created_at,period_start,period_end,snapshot')
    .eq('workspace_id', workspace).eq('id', report).maybeSingle()
  if (error) return new Response('Export unavailable', { status: 503 })
  if (!data) notFound()
  const result = reportSnapshot.safeParse(data.snapshot)
  if (!result.success) return new Response('Snapshot format unavailable', { status: 422 })
  const approved=await db.from('report_drafts').select('narrative,metric_refs,reviewed_at').eq('report_id',report).eq('state','approved').maybeSingle()
  if (approved.error) return new Response('Export unavailable',{status:503})
  const details = result.data
  const window = reportWindow(data.period_start,data.period_end,details)
  const csv = csvRow(['Field','Value']) +
    csvRow(['Report', data.title]) + csvRow(['Generated', formatPortalTime(data.created_at)]) +
    csvRow(['Start', formatPortalTime(window.start)]) + csvRow(['End (exclusive)', formatPortalTime(window.end)]) +
    csvRow(['Calculation version', details.version]) + csvRow(['Signals', details.signals]) +
    csvRow(['Negative', details.negative]) + csvRow(['Reviewed', details.reviewed]) +
    details.sources.map(source => csvRow(['Source', source.name + ' (' + source.provider + ')']) +
      (source.signals===undefined ? '' : csvRow(['Source counts',source.signals+' signals, '+source.negative+' negative, '+source.reviewed+' reviewed']))).join('') +
    (approved.data ? csvRow(['Approved agent narrative',approved.data.narrative])+csvRow(['Cited metrics',approved.data.metric_refs.join(', ')])+
      csvRow(['Approved',approved.data.reviewed_at ? formatPortalTime(approved.data.reviewed_at) : '']) : '')
  return new Response(csv, { headers: {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="marketing-portal-report.csv"',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  } })
}
