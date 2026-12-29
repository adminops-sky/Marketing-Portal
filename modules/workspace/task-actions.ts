'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { priorities, taskOperators } from './contracts'
import { taskInput } from './inputs'
import { requireWorkspaceFeature } from './session'

const taskErrors: Partial<Record<string, string>> = {
  '42501':'permission', '23503':'reference', '23514':'state',
  'PT429':'rate', 'PT409':'state', 'P0002':'reference', 'PGRST202':'migration', 'PGRST204':'migration', '42703':'migration',
}

function finishTaskChange(wid: string, error: { code: string } | null, notice: string) {
  if (error) return taskErrors[error.code] ?? 'server'
  revalidatePath('/w/' + wid, 'layout')
  return notice
}

export async function createTask(wid: string, form: FormData) {
  const { db, user, role, listening, listeningWrite } = await requireWorkspaceFeature(wid, 'tasks', 'editor')
  if (!taskOperators.includes(role)) return 'permission'
  const input = taskInput.safeParse({ priority:priorities[1], ...Object.fromEntries(form) })
  if (!input.success) return 'invalid'
  if (input.data.signal_id && !listening) return 'permission'
  const budget = await db.rpc('take_workspace_budget', { wid, operation_name:'mutation' })
  if (budget.error) return 'server'
  if (!budget.data) return 'rate'
  const {client_account_id,...task} = input.data
  const [{ error }, post] = await Promise.all([
    db.from('tasks').insert({ workspace_id:wid, created_by:user, ...task, ...(client_account_id ? {client_account_id} : {}) }),
    task.signal_id && listeningWrite ? db.from('signals').select('review_status,sentiment').eq('workspace_id',wid).eq('id',task.signal_id).maybeSingle() : null,
  ])
  const notice = finishTaskChange(wid, error, 'saved')
  if (error || !task.signal_id || !post) return notice
  // The task is saved, whatever happens now. Somebody works on the post from here on, so it no longer waits for a review.
  const failure = post.error ?? (post.data?.review_status==='pending'
    ? (await db.rpc('review_signal',{ wid, sid:task.signal_id, review:'investigate', polarity:post.data.sentiment })).error : null)
  return failure ? 'postWaits' : notice
}

export async function assignTask(wid: string, task: string, form: FormData) {
  const { db, role } = await requireWorkspaceFeature(wid,'tasks','editor')
  if (!taskOperators.includes(role)) return 'permission'
  const assignee = z.union([z.uuid(),z.literal('')]).safeParse(form.get('assignee_id'))
  if (!z.uuid().safeParse(task).success || !assignee.success) return 'invalid'
  const { error } = await db.rpc('assign_workspace_task',{ wid, tid:task, assignee_id:assignee.data || null })
  return error?.code==='23514' ? 'assignee' : finishTaskChange(wid, error, 'assigned')
}

export async function deleteTask(wid: string, task: string, _: string, form: FormData) {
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
  revalidatePath('/w/'+wid,'layout')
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
