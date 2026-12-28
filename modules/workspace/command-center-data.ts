import 'server-only'
import { z } from 'zod'
import { reportingDays, type chartPeriod } from './command-center-period'
import type { requireWorkspace } from './session'

const count = z.number().int().nonnegative()
const series = z.array(z.object({ day:z.string(), total:count }))
const breakdown = z.array(z.object({ label:z.string(), total:count }))
const titlePreview = z.array(z.string()).max(4)
const workload = z.object({
  assigned:count, active:count, review:count, finished:count, overdue:count,
  rating:z.number().nullable(), rated:count,
})
const schema = z.object({
  members:z.array(workload.extend({
    id:z.uuid(), name:z.string(), jobTitle:z.string().nullable().optional(), role:z.string(), department:z.string().nullable(),
    seconds:count, taskSeconds:count, capacity:z.number().nullable(), progress:z.array(z.object({
      day:z.string(),total:count,created:count,statuses:z.record(z.string(),count).optional(),
      statusTitles:z.record(z.string(),titlePreview).optional(),
      completedTitles:titlePreview.optional(),createdTitles:titlePreview.optional(),
    })).default([]),
  })),
  tasks:workload.extend({ series, breakdown, queue:z.array(z.object({
    id:z.uuid(), title:z.string(), due:z.string().nullable(), status:z.string(), priority:z.string(),
    person:z.uuid().nullable(), project:z.string().nullable(), seconds:count,
  })) }).nullable(),
  accounts:z.array(z.object({id:z.uuid(),name:z.string(),created_at:z.string(),people:count,seconds:count,assigned:count,finished:count})).nullable(),
  projects:z.array(z.object({id:z.uuid(),name:z.string(),created_at:z.string(),assigned:count,finished:count})).nullable(),
  listening:z.object({series,breakdown,signals:count,pending:count,sources:count,lastSync:z.string().nullable()}).nullable(),
})

export type CommandCenterAnalytics = z.infer<typeof schema>

export async function commandCenterAnalytics(ctx:Awaited<ReturnType<typeof requireWorkspace>>, period?: ReturnType<typeof chartPeriod>) {
  const wid = ctx.workspace.id
  const result = period?.unit === 'range'
    ? await ctx.db.rpc('command_center_range_analytics',{wid,from_day:period.date,to_day:period.end})
    : period ? await ctx.db.rpc('command_center_period_analytics',{wid,period_unit:period.unit,anchor_day:period.date})
      : await ctx.db.rpc('command_center_analytics',{wid})
  if (result.error) {
    console.warn('Overview numbers failed to load', result.error.code || result.status)
    return {data:null,error:result.error}
  }
  const analytics = schema.safeParse(result.data)
  if (!analytics.success) console.warn('Unexpected answer for the Overview numbers', analytics.error.issues.map(issue=>issue.path.join('.')))
  return {data:analytics.data ?? null,error:null}
}


export async function personalListeningActivity(ctx:Awaited<ReturnType<typeof requireWorkspace>>,period:ReturnType<typeof chartPeriod>) {
  const result=await ctx.db.rpc('dashboard_listening_activity',{wid:ctx.workspace.id,...reportingDays(period)})
    .abortSignal(AbortSignal.timeout(8000))
  if (['PGRST202','42883'].includes(result.error?.code ?? '')) {
    const days=reportingDays(period)
    if (days.to_day===period.today && Date.parse(days.to_day)-Date.parse(days.from_day)===6*86_400_000) {
      const previous=await ctx.db.rpc('overview',{wid:ctx.workspace.id}).abortSignal(AbortSignal.timeout(8000))
      const legacy=z.object({series,last_sync:z.string().nullable()}).safeParse(previous.data).data
      return {data:legacy ? {series:legacy.series,breakdown:[],lastSync:legacy.last_sync} : null,error:previous.error}
    }
  }
  if (result.error) return {data:null,error:result.error}
  return {data:z.object({series,breakdown,lastSync:z.string().nullable()}).safeParse(result.data).data ?? null,error:null}
}
