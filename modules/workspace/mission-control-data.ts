import 'server-only'

import { z } from 'zod'
import { isPersonalTaskRole } from './contracts'
import type { requireWorkspace } from './session'

const count = z.number().int().nonnegative()
const schema = z.object({
  review:z.object({active:count,in_review:count,finished:count,rated:count,rating_points:count,ratings:z.array(count)}).nullable(),
  trend:z.array(z.object({day:z.iso.date(),active:count,review:count,finished:count})).max(14),
  running:count,paused:count,
  timers:z.array(z.object({id:z.uuid(),state:z.enum(['running','paused']),note:z.string(),elapsed_seconds:count,
    resumed_at:z.string().nullable(),title:z.string().nullable()})).max(3),
})
export type MissionControlData = z.infer<typeof schema>

export async function loadMissionControl(ctx:Awaited<ReturnType<typeof requireWorkspace>>,showTasks:boolean,showTime:boolean) {
  const mine = isPersonalTaskRole(ctx.role)
  const {data,error} = await ctx.db.rpc('mission_control_summary',{
    wid:ctx.workspace.id,only_mine:mine,show_tasks:showTasks,show_time:showTime,
  }).abortSignal(AbortSignal.timeout(8000))
  if (error) console.warn('Mission Control summary could not load',error.code)
  return {mine,data:error?undefined:schema.safeParse(data).data}
}
