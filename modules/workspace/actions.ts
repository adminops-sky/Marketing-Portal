'use server'
import { revalidatePath } from 'next/cache'
import { notFound, redirect } from 'next/navigation'
import { z } from 'zod'
import { listQuery } from '@/modules/listening/signal-labels'
import { collectQueuedPage } from '@/modules/listening/web-collection'
import { serviceDatabase } from '@/lib/supabase'
import { actionBlocked, sourceAdmins } from './contracts'
import { taskStatusInput } from './inputs'
import { requireWorkspace, requireWorkspaceFeature } from './session'
import { canOpenWorkspaceView, workspaceViewPath, type WorkspaceView } from './navigation'

const commands = ['source-schedule', 'collect', 'collect-comments'] as const
type Command = typeof commands[number]
const view: Record<Command, WorkspaceView> = { 'source-schedule': 'sources', collect: 'sources', 'collect-comments': 'signals' }

const taskMoveInput = z.object({ task: z.uuid(), status: taskStatusInput })
const taskMoveErrors: Partial<Record<string, 'permission' | 'reference' | 'rate' | 'state'>> = {
  '42501': 'permission', 'P0002': 'reference', 'PT429': 'rate', '23514': 'state',
}

export async function moveWorkspaceTask(wid: string, form: FormData) {
  const { db } = await requireWorkspaceFeature(wid,'tasks','editor')
  const input = taskMoveInput.safeParse(Object.fromEntries(form))
  if (!input.success) return 'invalid' as const
  const budget = await db.rpc('take_workspace_budget', { wid, operation_name: 'mutation' })
  if (budget.error) return 'server' as const
  if (!budget.data) return 'rate' as const

  const { error } = await db.rpc('move_task', { wid, tid: input.data.task, new_status: input.data.status })
  if (error) {
    const notice = taskMoveErrors[error.code]
    if (notice === 'state' || notice === 'reference') revalidatePath('/w/' + wid, 'layout')
    if (notice) return notice
    console.error('Workspace command failed', { command: 'move', code: error.code })
    return 'server' as const
  }

  revalidatePath('/w/' + wid, 'layout')
  return 'saved' as const
}

export async function workspaceAction(wid: string, command: Command, form: FormData) {
  if (!commands.includes(command)) notFound()
  const { db, role, listeningWrite, features } = await requireWorkspace(wid)
  const fields = Object.fromEntries(form)
  const competitorComments = command==='collect-comments' && fields.origin==='competitors'
  const destination = competitorComments ? 'competitors' : view[command]
  if (!canOpenWorkspaceView(destination, role, features)) notFound()
  const path = workspaceViewPath(wid,destination)
  const query = command==='collect-comments' ? listQuery(fields.back) : new URLSearchParams()
  const fail = (notice: string = 'invalid'): never => {
    query.set('notice', notice)
    redirect(path + '?' + query)
  }
  const allowed = (roles: string[]) => {
    if (!roles.includes(role)) fail('permission')
  }
  const value = <T>(schema: z.ZodType<T>, data: unknown): T => {
    const result = schema.safeParse(data)
    return result.success ? result.data : fail()
  }
  const id = (key: string) => value(z.uuid(), fields[key])
  if (!listeningWrite) return fail('permission')
  const budget = await db.rpc('take_workspace_budget',{wid,operation_name:'mutation'})
  if (budget.error) return fail('server')
  if (!budget.data) return fail('rate')
  let error: { code: string; message: string } | null
  let collectionRun: string | null = null
  const pauseSchedule = fields.intent==='pause' || fields.cadence==='off'
  switch (command) {
    case 'collect': {
      allowed(sourceAdmins)
      if (!serviceDatabase()) return fail('collectionServerSetup')
      ;({ error, data:collectionRun } = await db.rpc('queue_web_collection', {
        wid, sid:id('source'), parent_id:null, use_checkpoint:fields.page==='next',
      }))
      break
    }
    case 'collect-comments': {
      allowed(sourceAdmins)
      const post_id = id('signal')
      if (!serviceDatabase()) return fail('collectionServerSetup')
      ;({ error, data:collectionRun } = await db.rpc('queue_web_collection', {
        wid, sid:null, parent_id:post_id, use_checkpoint:false,
      }))
      break
    }
    case 'source-schedule': {
      allowed(sourceAdmins)
      const cadence = pauseSchedule ? 'off' : value(z.enum(['interval','daily','once']), fields.cadence)
      const every_minutes = cadence === 'interval' ? value(z.coerce.number().int().min(5).max(1440), fields.minutes) : null
      const local_time = cadence === 'daily' || cadence === 'once' ? value(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), fields.time) : null
      const local_date = cadence === 'once' ? value(z.iso.date(), fields.date) : null
      ;({ error } = await db.rpc('save_source_collection_schedule', { wid, sid:id('source'), cadence, every_minutes, local_time, local_date }))
      break
    }
  }
  if (error) {
    if (error.code === 'P1004') return fail('creditQuota')
    if (error.code === 'P1001') return fail('dailyCredits')
    if (error.code === 'P1002') return fail('collectionHourlyLimit')
    if (error.code === 'P1003') return fail('pagePending')
    if (error.code === 'P1005') return fail('collectionCooldown')
    if (error.code === 'PGRST202' || error.code === '42883') return fail('migration')
    if (error.code === '23505') return fail('duplicate')
    if (error.code === 'PT429') return fail('rate')
    if (error.code === '55000') return fail('provider')
    if (error.code === '42501') return fail(actionBlocked(error) ? 'actionBlocked' : 'permission')
    if (error.code === '23514') return fail(command==='source-schedule' ? 'scheduleInvalid' : 'state')
    if (error.code === '23P01') return fail('overlap')
    if (error.code === '23503') return fail('reference')
    console.error('Workspace command failed', { command, code: error.code })
    return fail('server')
  }
  const collectionNotice = collectionRun ? await collectQueuedPage(wid,collectionRun) : null
  revalidatePath('/w/' + wid, 'layout')
  query.set('notice', collectionNotice ?? (
    command==='collect' || command==='collect-comments' ? 'collectionWaiting'
    : command==='source-schedule' ? (pauseSchedule ? 'schedulePaused' : 'scheduleEnabled') : 'saved')
  )
  redirect(path + '?' + query)
}
