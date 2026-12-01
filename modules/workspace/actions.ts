'use server'
import { revalidatePath } from 'next/cache'
import { notFound, redirect } from 'next/navigation'
import { z } from 'zod'
import { collectionPlatforms, validateReference } from '@/modules/listening/scrapecreators'
import { collectQueuedPage } from '@/modules/listening/web-collection'
import { serviceDatabase } from '@/lib/supabase'
import {
  campaignInput, campaignManagers, listeningPurposes, listeningRoles, managers, projectInput, reportInput, reviews, sentiments, sourceAdmins,
  taskStatusInput,
} from './contracts'
import { requireWorkspace, requireWorkspaceFeature } from './session'
import { canOpenWorkspaceView, workspaceViewPath, type WorkspaceView } from './navigation'

const commands = ['project', 'campaign', 'source', 'source-schedule', 'source-account', 'collect', 'collect-comments', 'signal-review', 'report'] as const
type Command = typeof commands[number]
const view: Record<Command, WorkspaceView> = {
  project: 'projects', campaign: 'campaigns', source: 'sources',
  collect: 'sources', 'signal-review': 'signals', report: 'reports',
  'source-schedule': 'sources', 'source-account': 'sources', 'collect-comments': 'signals',
}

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
  const { db, role, accessLevel, listeningWrite, features } = await requireWorkspace(wid)
  const fields = Object.fromEntries(form)
  const competitorComments = command==='collect-comments' && fields.origin==='competitors'
  const destination = competitorComments ? 'competitors' : view[command]
  if (!canOpenWorkspaceView(destination, role, features)) notFound()
  const path = workspaceViewPath(wid,destination)
  const query = new URLSearchParams()
  if (competitorComments) {
    if (z.uuid().safeParse(fields.project).success) query.set('project',String(fields.project))
    if (z.uuid().safeParse(fields.source_filter).success) query.set('source',String(fields.source_filter))
    if (fields.days==='7' || fields.days==='90' || fields.days==='all') query.set('days',fields.days)
    if (typeof fields.category==='string' && fields.category.length<=20) query.set('category',fields.category)
  }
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
  if (accessLevel==='view') return fail('permission')
  if (['source','source-schedule','source-account','collect','collect-comments','signal-review','report'].includes(command) && !listeningWrite) return fail('permission')
  const budget = await db.rpc('take_workspace_budget',{wid,operation_name:'mutation'})
  if (budget.error) return fail('server')
  if (!budget.data) return fail('rate')
  let error: { code: string } | null
  let collectionRun: string | null = null
  const pauseSchedule = fields.intent==='pause' || fields.cadence==='off'
  switch (command) {
    case 'project': {
      allowed(managers)
      ;({ error } = await db.from('projects').insert({ workspace_id: wid, ...value(projectInput, fields) }))
      break
    }
    case 'campaign': {
      allowed(campaignManagers)
      ;({ error } = await db.from('campaigns').insert({ workspace_id: wid, ...value(campaignInput, fields) }))
      break
    }
    case 'source': {
      allowed(['owner','admin','manager','analyst'])
      const platform = value(z.enum(collectionPlatforms), fields.platform)
      const input = value(z.object({
        name: z.string().trim().min(1).max(100), reference: z.string().max(100), project_id: z.uuid(),
        provider: z.enum(['scrapecreators','creatorcrawl']).default('scrapecreators'),
        listening_purpose: z.enum(Object.keys(listeningPurposes) as (keyof typeof listeningPurposes)[]).default('community'),
        brand_name: z.string().trim().max(100).default(''),
      }), fields)
      if (input.listening_purpose !== 'community' && !input.brand_name) return fail()
      let reference: string
      try { reference = validateReference(platform, input.reference) } catch { return fail() }
      const provider = platform === 'tiktok' ? 'creatorcrawl' : input.provider
      ;({ error } = await db.from('sources').insert({ ...input, reference, platform, provider, workspace_id: wid }))
      break
    }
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
      if (!competitorComments) query.set('id',post_id)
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
    case 'source-account': {
      allowed(sourceAdmins)
      ;({ error } = await db.rpc('set_source_time_account', { wid, sid:id('source'), aid: fields.account ? id('account') : null }))
      break
    }
    case 'signal-review': {
      allowed([...listeningRoles, 'lead'])
      const sid = id('signal')
      if (fields.focus === 'yes') query.set('id',sid)
      ;({ error } = await db.rpc('review_signal', { wid, sid,
        polarity: value(z.enum(sentiments), fields.sentiment), review: value(z.enum(reviews), fields.review),
      }))
      break
    }
    case 'report': {
      allowed(listeningRoles)
      const input = value(reportInput, fields)
      ;({ error } = await db.rpc('create_report', { wid, label: input.title, first_day: input.period_start, last_day: input.period_end }))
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
    if (error.code === '42501') return fail('permission')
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
