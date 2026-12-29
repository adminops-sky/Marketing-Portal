'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { tooMany } from '@/modules/crm/access'
import { addAttachedFile, removeAttachedFile } from '@/modules/integrations/attached-files'
import { requireWorkspaceFeature } from './session'

async function changeComments(wid:string,task:string,cmd:{text:string}|{remove:string},failed:string,denied:string) {
  const {db}=await requireWorkspaceFeature(wid,'tasks','editor')
  const {error}=await db.rpc('task_comment',{wid,task,cmd})
  if (error) return error.code==='PT429' ? tooMany : error.code==='42501' ? denied : failed
  revalidatePath('/w/'+wid,'layout')
  return null
}

export async function addTaskComment(wid:string,task:string,text:string) {
  const input=z.object({task:z.uuid(),text:z.string().trim().min(1).max(1000)}).safeParse({task,text})
  if (!input.success) return 'Write a comment of up to 1,000 letters.'
  return changeComments(wid,task,{text:input.data.text},'The comment could not be saved. Try again.',
    'You can no longer write on this task. Refresh to check your access.')
}

export async function removeTaskComment(wid:string,task:string,comment:string) {
  const failed='The comment could not be removed. Try again.'
  if (!z.tuple([z.uuid(),z.uuid()]).safeParse([task,comment]).success) return failed
  return changeComments(wid,task,{remove:comment},failed,'This comment is already gone, or you may no longer remove it. Refresh the page.')
}

export async function addTaskFile(wid:string,task:string,form:FormData) {
  return addAttachedFile((await requireWorkspaceFeature(wid,'tasks','editor')).db,wid,'task',task,form)
}

export async function removeTaskFile(wid:string,file:string) {
  return removeAttachedFile((await requireWorkspaceFeature(wid,'tasks','editor')).db,wid,'task',file)
}
