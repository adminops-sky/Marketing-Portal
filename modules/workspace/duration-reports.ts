import 'server-only'
import { z } from 'zod'
import type { requireWorkspace } from './session'
import { loggedUnit } from './logged-time'
import { durationBounds, durationQueryParams } from './duration-filter'
import { timeFilters, type TimeQuery } from './time-management'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
export const taskTimeDashboard = z.object({
  summary:z.object({ tasks:z.number(),seconds:z.number(),approvedSeconds:z.number() }),
  rows:z.array(z.object({ id:z.uuid(),title:z.string(),entries:z.number(),seconds:z.number(),approvedSeconds:z.number() })),
})

export function durationReportParams(query:TimeQuery, role:string) {
  const {page,kind,scope,period,status}=timeFilters(query,role)
  return {
    ...durationQueryParams(query),display:loggedUnit(query.display),scope,period,status,page:String(page),
    ...(query.report==='tasks' ? {report:'tasks'} : {kind}),
  }
}

export function loadDurationReport(ctx:Context,query:TimeQuery,exportLimit?:number) {
  const bounds = durationBounds(query)
  if (!bounds.valid) return null
  const filters = timeFilters(query,ctx.role)
  const params = {
    wid:ctx.workspace.id,period_code:filters.period,scope_code:filters.scope,status_filter:filters.status,
    page_number:exportLimit ? 1 : filters.page,min_seconds:bounds.min,max_seconds:bounds.max,exclusive_max:bounds.exclusive,
    ...(exportLimit ? {page_size:exportLimit} : {}),
  }
  return query.report==='tasks'
    ? ctx.db.rpc('task_time_duration',params).abortSignal(AbortSignal.timeout(8000))
    : ctx.db.rpc('time_log_duration',{...params,kind_filter:filters.kind}).abortSignal(AbortSignal.timeout(8000))
}
