'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { requireTopicAdmin } from './topic-admin'
import { topicPreview, type TopicActionState } from './topic-data'

const mappings = z.array(z.string().regex(/^[a-z_]+:[a-z_]+$/)).min(1).max(64)
const topicName = z.string().trim().min(1).max(80)
const settingsPath = (wid:string) => '/w/'+wid+'/settings/notifications'

export async function saveTopic(wid:string,id:string|null,revision:number|null,
  _previous:TopicActionState,form:FormData):Promise<TopicActionState> {
  const {db} = await requireTopicAdmin(wid)
  const selected = mappings.safeParse(form.getAll('mapping'))
  if (!selected.success) return {error:'Select at least one supported event.'}
  if (form.get('intent')==='preview') {
    const {data,error} = await db.rpc('preview_portal_notification_topic',{wid,selected_mappings:selected.data})
    const preview = topicPreview.safeParse(data)
    return error || !preview.success ? {error:'Preview is unavailable. Check the selected events and try again.'}
      : {preview:preview.data}
  }
  const name = topicName.safeParse(form.get('name'))
  if (!name.success) return {error:'Enter a topic name between 1 and 80 characters.'}
  const {error} = await db.rpc('change_portal_notification_topic',{wid,operation:'save',topic_id:id,
    expected_revision:revision,topic_name:name.data,topic_enabled:form.has('enabled'),selected_mappings:selected.data})
  if (error) return {error:error.code==='23505' ? 'A topic already uses this name.'
    : error.code==='40001' ? 'This topic changed. Close the editor, refresh, and try again.'
    : error.code==='22023' ? 'Select supported notification events.'
    : error.code==='23514' ? 'This workspace already has 60 topics.' : 'The topic could not be saved. Try again.'}
  revalidatePath(settingsPath(wid))
  return {saved:true}
}

export async function archiveTopic(wid:string,id:string,revision:number):Promise<string> {
  const {db} = await requireTopicAdmin(wid)
  const {error} = await db.rpc('change_portal_notification_topic',{wid,operation:'archive',topic_id:id,
    expected_revision:revision,topic_name:null,topic_enabled:null,selected_mappings:null})
  if (error) return error.code==='40001' ? 'This topic changed. Refresh and try again.' : 'The topic could not be deleted. Try again.'
  revalidatePath(settingsPath(wid))
  redirect(settingsPath(wid)+'?saved=deleted')
}

export async function toggleNotificationTopics(wid:string,enabled:boolean) {
  const {db} = await requireTopicAdmin(wid)
  const {error} = await db.rpc('change_portal_notification_topic',{wid,operation:enabled?'enable':'pause',topic_id:null,
    expected_revision:null,topic_name:null,topic_enabled:null,selected_mappings:null})
  const path = settingsPath(wid)
  revalidatePath(path)
  redirect(path+(error?'?saved=error':enabled?'?saved=enabled':'?saved=paused'))
}
