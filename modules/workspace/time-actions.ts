'use server'

import { loggedUnit } from './logged-time'
import { durationQueryParams } from './duration-filter'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { database } from '@/lib/supabase'
import { requireWorkspaceFeature } from './session'
import { workspaceViewPath } from './navigation'
import { readOnlyRoles } from './contracts'
import { notConfirmed, type BulkResult, type BulkRow } from '@/lib/bulk'

const entryInput = z.object({
  task: z.preprocess(value => value || null, z.uuid().nullable()),
  account: z.preprocess(value => value || null, z.uuid().nullable()),
  note: z.string().trim().max(300).default(''), kind: z.enum(['task','meeting']),
})
const correction = entryInput.extend({
  date: z.iso.date(), start: z.iso.time(), end: z.iso.time(),
  editing: z.preprocess(value => value || null, z.uuid().nullable()),
})
const timerInput = entryInput.omit({account:true})
const score = z.coerce.number().int().min(1).max(5)
type Command = 'manual' | 'approve' | 'return' | 'note'
const approval = z.object({entry:z.uuid(),stars:score})
const remark = z.object({entry:z.uuid(),feedback:z.string().trim().min(1).max(1000)})
const invalid = 'Check the form fields and try again.'
const refusals: Record<string,string> = {
  '23514':'Choose a task or enter a work note. The end must be after the start on the same day, at most 16 hours later and not in the future. On the night the clock changes, choose a time that exists only once.',
  '23505':'A timer is already active for this task.',
  '42501':'Your role cannot change this entry.',
  '23503':'Choose a task from this workspace.',
  PT422:'Choose a client assigned to you.',
  PT429:'Too many updates. Try again in a minute.',
}
const timerCommand = z.enum(['start','pause','resume','stop'])
const activeTimer = z.object({
  id:z.uuid(), task_id:z.uuid().nullable(), note:z.string(), state:z.enum(['running','paused']),
  elapsed_seconds:z.number().int().nonnegative(), resumed_at:z.iso.datetime({offset:true}).nullable(),
  title:z.string().nullable().optional(), continued:z.boolean().optional(),
})

export async function changeLiveTimer(wid: string, command: z.infer<typeof timerCommand>, expected: string|null, form: FormData) {
  const operation = timerCommand.safeParse(command)
  const input = command==='start' ? timerInput.safeParse(Object.fromEntries(form)) : null
  if (!z.uuid().safeParse(wid).success || !operation.success || (command!=='start' && !z.uuid().safeParse(expected).success)) {
    return {error:'This timer is out of date. Reload the time tracker and try again.',refresh:true}
  }
  if (input && !input.success) return {error:'Select a task and work type, and keep the note within 300 characters.'}
  const entry = input?.data
  if (command==='start' && !entry?.task) return {error:'Choose a task before starting the timer.'}
  // Authorization lives in the RPC, so the timer does not need to load workspace chrome and permissions first.
  const db = await database()
  const { data, error, status } = await db.rpc('change_live_timer',{
    wid,command:operation.data,expected,tid:entry?.task??null,account:null,kind:entry?.kind??'task',entry_note:entry?.note??'',
  }).abortSignal(AbortSignal.timeout(8000))
  if (error) {
    if (status===401 || error.code==='PGRST301' || error.code==='PGRST303') {
      return {error:'Your session has ended. Sign in again to change your timer.'}
    }
    if (error.code==='23505' && error.message.includes('time_one_active_per_user')) {
      return {error:'This workspace still limits each member to one active timer.',refresh:true}
    }
    if (error.code==='23505' && error.message.includes('time_one_active_per_task')) {
      return {error:'A timer is already active for this task.',refresh:true}
    }
    const messages: Record<string,string> = {
      '23503':'Choose an available task in this workspace. The previous task may have been removed or cancelled.',
      '42501':'You don’t have permission to change this timer.',
      PT422:'This task’s timer needs the latest database update. Contact your administrator.',
      PT429:'Too many timer changes. Wait a minute and try again.',
      PT409:'Your timer changed in another tab. Check its current status before trying again.',
      PGRST202:'The timer service needs a database update. Contact your administrator.',
    }
    return {error:messages[error.code] ?? 'The timer change couldn’t be confirmed. Check the current timer before trying again.',
      refresh:status===0 || status>=500 || ['PT409','23505'].includes(error.code)}
  }
  if (command==='stop') return { timer:null }
  const result = activeTimer.safeParse(data)
  return result.success ? { timer:result.data } : { error:'The timer changed, but its latest status couldn’t load. Check the current timer.', refresh:true }
}

export async function deleteTimeLogEntry(wid:string, entry:string) {
  const {db,role} = await requireWorkspaceFeature(wid,'time','editor')
  if (readOnlyRoles.includes(role) || !z.uuid().safeParse(entry).success) return 'Choose a time entry you can edit.'
  const {error} = await db.rpc('delete_own_time_entry',{wid,eid:entry})
  if (error?.code==='PT429') return 'Too many updates. Try again in a minute.'
  if (error?.code==='42501') return 'Only your own stopped entries that are pending or returned can be deleted.'
  if (error) return 'The time entry could not be deleted. Try again.'
  revalidatePath(workspaceViewPath(wid,'time'))
  return ''
}

/** The database approves up to 25 entries in one request, all of them or none. */
export async function approveTimeEntries(wid:string, rows:BulkRow[], stars:string):Promise<BulkResult> {
  const {db} = await requireWorkspaceFeature(wid,'time','editor')
  const picked = z.array(z.uuid()).min(1).max(100).parse(rows.map(row=>row.id))
  const rating = score.parse(stars)
  const failed:string[] = []
  let error:string|undefined
  for (let from=0; from<picked.length; from+=25) {
    const entries = picked.slice(from,from+25)
    const result = await db.rpc('approve_time_entries',{wid,entries,stars:rating})
    if (!result.error) continue
    if (!result.error.code) {
      revalidatePath('/w/'+wid,'layout')
      return {failed:[...failed,...picked.slice(from)],...notConfirmed}
    }
    failed.push(...entries)
    error ??= result.error.code==='PT429' ? 'Too many updates. Try again in a minute.'
      : result.error.code==='42501' ? 'Choose only pending entries that you can review.'
      : 'An entry is no longer pending. Refresh the list and check your selection.'
  }
  revalidatePath('/w/'+wid,'layout')
  return {failed,error}
}

/** A refusal returns its reason, so the form keeps what was typed. */
export async function timeAction(wid: string, command: Command, _: string, form: FormData): Promise<string> {
  const { db } = await requireWorkspaceFeature(wid,'time','editor')
  const path = workspaceViewPath(wid, 'time')
  const fields = Object.fromEntries(form)
  const params = new URLSearchParams({display:loggedUnit(form.get('filter_display'))})
  for (const key of ['scope','period','kind','status','page','size','sort']) {
    const value = form.get('filter_' + key)
    if (typeof value === 'string' && /^-?[a-z0-9]{1,8}$/.test(value)) params.set(key,value)
  }
  const client = z.uuid().safeParse(form.get('filter_client'))
  if (client.success) params.set('client',client.data)
  const duration = durationQueryParams(Object.fromEntries(
    ['duration','unit','minimum','maximum','minimumSeconds','maximumSeconds'].flatMap(key=>{
      const value = form.get('filter_'+key)
      return typeof value==='string' ? [[key,value]] : []
    }),
  ))
  for (const [key,value] of Object.entries(duration)) params.set(key,value)
  let result
  switch (command) {
    case 'manual': {
      const row = correction.safeParse(fields).data
      if (!row) return invalid
      result = await db.rpc('log_account_cairo_time', { wid, account:row.account, tid:row.task, entry_note:row.note, kind:row.kind,
        work_date:row.date, start_local:row.start, end_local:row.end, editing:row.editing })
      break
    }
    case 'approve': {
      const row = approval.safeParse(fields).data
      if (!row) return invalid
      result = await db.rpc('review_time_entry', {wid, eid:row.entry, decision:'approved', stars:row.stars, feedback:''})
      break
    }
    case 'return':
    case 'note': {
      const row = remark.safeParse(fields).data
      if (!row) return invalid
      result = command === 'note' ? await db.rpc('add_time_note', {wid, eid:row.entry, body:row.feedback})
        : await db.rpc('review_time_entry', {wid, eid:row.entry, decision:'returned', stars:null, feedback:row.feedback})
      break
    }
    default: return invalid
  }
  if (result.error) {
    const {code} = result.error
    return code === '23514' && command !== 'manual' ? 'The review state changed. Refresh and check your selection.'
      : refusals[code] ?? 'The change could not be saved. Try again.'
  }
  revalidatePath('/w/' + wid, 'layout')
  const overlap = command === 'manual' && z.object({overlap:z.literal(true)}).safeParse(result.data).success
  params.set('timeNotice', overlap ? 'overlap' : 'saved')
  redirect(path + '?' + params)
}
