import 'server-only'

import { reportingDays, type chartPeriod } from './command-center-period'
import { z } from 'zod'
import { isPersonalTaskRole } from './contracts'
import { taskStatusInput } from './inputs'
import type { requireWorkspace } from './session'

const count = z.number().int().nonnegative()
const schema = z.object({
  queue:z.array(z.object({id:z.uuid(),title:z.string(),project_id:z.uuid().nullable(),client_account_id:z.uuid().nullable(),
    due_on:z.iso.date().nullable(),due_time:z.string().nullable(),
    priority:z.string(),status:taskStatusInput})).max(5),
  review:z.object({active:count,in_review:count,finished:count,
    // Every open task, whatever the dates. The other counts are the tasks created in them.
    overdue:count.optional(),open:count.optional(),waiting:count.optional(),rated:count,rating_points:count,ratings:z.array(count)}).nullable(),
  trend:z.array(z.object({day:z.iso.date(),active:count,review:count,finished:count})).max(366),
  running:count,paused:count,
  timers:z.array(z.object({id:z.uuid(),state:z.enum(['running','paused']),note:z.string(),elapsed_seconds:count,
    resumed_at:z.string().nullable(),title:z.string().nullable()})).max(3),
})
export type MissionControlData = z.infer<typeof schema>

export async function loadMissionControl(ctx:Awaited<ReturnType<typeof requireWorkspace>>,showTasks:boolean,showTime:boolean,period:ReturnType<typeof chartPeriod>,mine=isPersonalTaskRole(ctx.role)) {
  const {data,error} = await ctx.db.rpc('mission_control_period',{
    ...reportingDays(period),
    wid:ctx.workspace.id,only_mine:mine,show_tasks:showTasks,show_time:showTime,
  }).abortSignal(AbortSignal.timeout(8000))
  if (error) console.warn('Mission Control summary could not load',error.code)
  return {mine,error,data:error?undefined:schema.safeParse(data).data}
}
