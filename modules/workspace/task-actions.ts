'use server'

import { revalidatePath } from 'next/cache'
import { after } from 'next/server'
import { redirect, RedirectType } from 'next/navigation'
import { z } from 'zod'
import { cloudinaryConfig } from '@/modules/integrations/cloudinary'
import { removeObsoleteObjects } from '@/modules/integrations/asset-files'
import { onlyChanged } from './clients'
import { actionBlocked, addsTasks, priorities, taskOperators } from './contracts'
import { taskChange, taskInput } from './inputs'
import { workspaceViewPath } from './navigation'
import { requireWorkspaceFeature } from './session'

const taskErrors: Partial<Record<string, string>> = {
  '42501':'permission', '23503':'reference', '23514':'state',
  'PT429':'rate', 'PT409':'state', 'P0002':'reference', 'PGRST202':'migration', 'PGRST204':'migration', '42703':'migration',
}

function finishTaskChange(wid: string, error: { code: string; message: string } | null, notice: string) {
  if (error) return actionBlocked(error) ? 'actionBlocked' : taskErrors[error.code] ?? 'server'
  revalidatePath('/w/' + wid, 'layout')
  return notice
}

export async function createTask(wid: string, form: FormData) {
  const ctx = await requireWorkspaceFeature(wid, 'tasks', 'editor')
  const { db, user, listening, listeningWrite } = ctx
  if (!addsTasks(ctx)) return 'permission'
  const input = taskInput.safeParse({ priority:priorities[1], ...Object.fromEntries(form) })
  if (!input.success) return 'invalid'
  const task = input.data
  if (task.signal_id && !listening) return 'permission'
  if (task.campaign_id) {
    const campaign = await db.from('campaigns').select('project_id').eq('workspace_id',wid).eq('id',task.campaign_id).maybeSingle()
    if (campaign.error) return 'server'
    if (!campaign.data) return 'reference'
    task.project_id = campaign.data.project_id
  }
  const budget = await db.rpc('take_workspace_budget', { wid, operation_name:'mutation' })
  if (budget.error) return 'server'
  if (!budget.data) return 'rate'
  const [{ error }, post] = await Promise.all([
    db.from('tasks').insert({ workspace_id:wid, created_by:user, ...task }),
    task.signal_id && listeningWrite ? db.from('signals').select('review_status,sentiment').eq('workspace_id',wid).eq('id',task.signal_id).maybeSingle() : null,
  ])
  // The rules of the database for a new task: 23514 is a person who cannot work on tasks, 42501 a person, client, post or lead that is out of reach by now.
  const notice = error?.code==='23514' ? 'assignee' : error?.code==='42501' && !actionBlocked(error) ? 'taskDenied' : finishTaskChange(wid, error, 'saved')
  if (error || !task.signal_id || !post) return notice
  // The task is saved, whatever happens now. Somebody works on the post from here on, so it no longer waits for a review.
  const failure = post.error ?? (post.data?.review_status==='pending'
    ? (await db.rpc('review_signal',{ wid, sid:task.signal_id, review:'investigate', polarity:post.data.sentiment })).error : null)
  return failure ? 'postWaits' : notice
}

/** `was` is what the form started with. Only what differs is saved. */
export async function changeTask(wid: string, task: string, was: object, form: FormData) {
  const { db } = await requireWorkspaceFeature(wid,'tasks','editor')
  const input = taskChange.safeParse(Object.fromEntries(form))
  if (!z.uuid().safeParse(task).success || !input.success) return 'invalid'
  const { due_on, due_time } = input.data, change = onlyChanged(input.data,taskChange.safeParse(was).data ?? {})
  // The database keeps a time only with a date, so the two go together.
  const { error } = await db.rpc('change_task',{ wid, task, change:'due_on' in change || 'due_time' in change ? {...change,due_on,due_time} : change })
  // 42501 is somebody whose task was given to another person while the form was open.
  return error?.code==='PT409' || (error?.code==='42501' && !actionBlocked(error)) ? 'taskChanged' : finishTaskChange(wid, error, 'saved')
}

export async function assignTask(wid: string, task: string, form: FormData) {
  const { db } = await requireWorkspaceFeature(wid,'tasks','editor')
  const assignee = z.union([z.uuid(),z.literal('')]).safeParse(form.get('assignee_id'))
  if (!z.uuid().safeParse(task).success || !assignee.success) return 'invalid'
  const { error } = await db.rpc('assign_workspace_task',{ wid, tid:task, assignee_id:assignee.data || null })
  return error?.code==='23514' ? 'assignee' : finishTaskChange(wid, error, 'assigned')
}

/** `list` is for the page of the task, which is gone afterwards: the filters and order of the list to go back to. */
export async function deleteTask(wid: string, task: string, list: Record<string,string>|null, _: string, form: FormData) {
  const { db, role } = await requireWorkspaceFeature(wid,'tasks','full')
  if (!taskOperators.includes(role) || !z.uuid().safeParse(task).success) return 'You do not have permission to delete this task.'
  const confirmation = form.get('confirmation')
  if (typeof confirmation!=='string' || !confirmation) return 'Reopen the confirmation and try again.'
  const { error } = await db.rpc('delete_workspace_task',{ wid, tid:task, confirmation })
  if (error?.code==='42501') return 'You do not have permission to delete this task.'
  if (error?.code==='P0002') return 'This task has already been removed or is no longer available.'
  if (error?.code==='23514') return 'The task title changed. Refresh the page and confirm again.'
  if (error?.code==='PT409') return 'Stop and save the active timer before deleting this task.'
  if (error?.code==='PT429') return 'Too many task changes. Try again in a minute.'
  if (error) return 'The task could not be deleted. Try again.'
  if (cloudinaryConfig()) after(()=>removeObsoleteObjects(wid))
  revalidatePath('/w/'+wid,'layout')
  if (list) redirect(workspaceViewPath(wid,'tasks')+'?'+new URLSearchParams({...list,notice:'taskDeleted'}),RedirectType.replace)
  return ''
}

export async function reviewTask(wid: string, task: string, assignee: string, changes: boolean, form: FormData) {
  const { db } = await requireWorkspaceFeature(wid,'tasks','editor')
  const input = z.object({
    task:z.uuid(), assignee:z.uuid(), feedback:z.string().trim().max(1000),
    stars:changes ? z.null() : z.coerce.number().int().min(1).max(5),
  }).safeParse({task,assignee,feedback:form.get('feedback') ?? '',stars:changes ? null : form.get('stars')})
  if (!input.success || (changes && !input.data.feedback)) return 'invalid'
  const { error } = await db.rpc('review_workspace_task',{
    wid, tid:input.data.task, expected_assignee:input.data.assignee, stars:input.data.stars,
    feedback:input.data.feedback, request_changes:changes,
  })
  return finishTaskChange(wid, error, changes ? 'taskChanges' : 'taskReviewed')
}
