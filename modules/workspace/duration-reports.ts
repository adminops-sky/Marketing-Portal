import 'server-only'
import { z } from 'zod'
import type { requireWorkspace } from './session'
import { sizeParam } from '@/lib/page-size'
import { tableState } from '@/lib/table-state'
import { loggedUnit } from './logged-time'
import { durationBounds, durationQueryParams } from './duration-filter'
import { canViewTeamTime, timeFilters, type TimeQuery } from './time-management'
import { workspaceViewPath } from './navigation'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
export const taskTimeDashboard = z.object({
  summary:z.object({ tasks:z.number(),seconds:z.number(),approvedSeconds:z.number() }),
  rows:z.array(z.object({ id:z.uuid(),title:z.string(),entries:z.number(),seconds:z.number(),approvedSeconds:z.number() })),
})

export function durationReportParams(query:TimeQuery, role:string) {
  const {page,size,kind,scope,period,status}=timeFilters(query,role)
  return {
    ...durationQueryParams(query),display:loggedUnit(query.display),scope,period,status,page:String(page),...sizeParam(size),
    ...(query.report==='tasks' ? {report:'tasks'} : {kind}),
  }
}

/** The time log, or with report=tasks the time by task. Usual choices stay out of the address. */
export function timeTable(ctx:Context,query:TimeQuery) {
  const tasks = query.report==='tasks'
  const {scope,period,status,kind} = timeFilters(query,ctx.role)
  const display = loggedUnit(query.display)
  const chosen = (value:string,usual='all') => value===usual ? '' : value
  return tableState(workspaceViewPath(ctx.workspace.id,'time'),query,{hash:'#time-log-title',
    sorts:tasks ? ['title','entries','seconds','approved'] : ['started','seconds','status'],sort:tasks ? '-seconds' : '-started',
    filters:{scope:chosen(scope,canViewTeamTime(ctx.role) ? 'visible' : 'mine'),period:chosen(period),status:chosen(status),
      ...(tasks ? {} : {kind:chosen(kind)}),...(query.duration==='any' ? {} : durationQueryParams(query))},
    keep:{...(tasks ? {report:'tasks'} : {}),...(display==='auto' ? {} : {display})}})
}

export function loadDurationReport(ctx:Context,query:TimeQuery,exportLimit?:number) {
  const bounds = durationBounds(query)
  if (!bounds.valid) return null
  const filters = timeFilters(query,ctx.role)
  const {page,size,sort} = timeTable(ctx,query)
  const params = {
    wid:ctx.workspace.id,period_code:filters.period,scope_code:filters.scope,status_filter:filters.status,
    page_number:exportLimit ? 1 : page,min_seconds:bounds.min,max_seconds:bounds.max,exclusive_max:bounds.exclusive,
    page_size:exportLimit ?? size,sort_by:sort,
  }
  return query.report==='tasks'
    ? ctx.db.rpc('task_time_duration',params).abortSignal(AbortSignal.timeout(8000))
    : ctx.db.rpc('time_log_duration',{...params,kind_filter:filters.kind}).abortSignal(AbortSignal.timeout(8000))
}
