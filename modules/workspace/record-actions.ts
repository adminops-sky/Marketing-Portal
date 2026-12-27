'use server'

import { revalidatePath } from 'next/cache'
import { notFound, redirect, RedirectType } from 'next/navigation'
import { z } from 'zod'
import { sourceAdmins } from './contracts'
import { projectInput } from './inputs'
import { collectionPlatforms, validateReference } from '@/modules/listening/scrapecreators'
import { workspaceViewPath } from './navigation'
import { requireWorkspaceFeature } from './session'

export async function editWorkspaceProject(wid: string, pid: string, _: string, form: FormData) {
  const { db, role } = await requireWorkspaceFeature(wid, 'projects', 'editor')
  if (!sourceAdmins.includes(role) || !z.uuid().safeParse(pid).success) notFound()

  const input = projectInput.safeParse(Object.fromEntries(form))
  if (!input.success) return 'Check the project name, brand, and description.'
  const { error } = await db.rpc('update_workspace_project', {
    wid, pid, label: input.data.name, brand_name: input.data.brand, details: input.data.description,
  })
  if (error?.code === '42501') notFound()
  if (error?.code === 'P0002') return 'This project is no longer available.'
  if (error?.code === 'PT429') return 'Too many requests. Wait a minute, then try again.'
  if (error?.code === 'PGRST202' || error?.code === '42883') return 'Editing projects requires the latest database migration.'
  if (error) return 'The project could not be saved. Try again.'
  revalidatePath('/w/' + wid, 'layout')
  return 'saved'
}

export async function editListeningSource(wid: string, sid: string, platform: string, _: string, form: FormData) {
  const {db,role} = await requireWorkspaceFeature(wid,'listening','editor')
  if (!sourceAdmins.includes(role) || !z.uuid().safeParse(sid).success) notFound()
  const network = z.enum(collectionPlatforms).safeParse(platform)
  const input = z.object({
    name:z.string().trim().min(1).max(100), reference:z.string().trim().min(1).max(100),
    purpose:z.enum(['community','competitor','owned']), brand:z.string().trim().max(100),
  }).safeParse(Object.fromEntries(form))
  if (!network.success || !input.success) return 'Check the source name, reference and monitoring purpose.'
  if (input.data.purpose !== 'community' && !input.data.brand) return 'Enter a brand for an owned or competitor source.'
  let reference
  try { reference = validateReference(network.data,input.data.reference) }
  catch { return 'Enter a valid public reference for this platform.' }
  const {error} = await db.rpc('update_listening_source',{
    wid,sid,label:input.data.name,target_reference:reference,purpose:input.data.purpose,brand:input.data.brand,
  })
  if (error?.code==='42501') notFound()
  if (error?.code==='P0002') return 'This source is no longer available.'
  if (error?.code==='PT409') return 'Keep the public reference for this source or register a separate source for the new reference.'
  if (error?.code==='23505') return 'That reference is already registered for this provider and project.'
  if (error?.code==='PT429') return 'Too many requests. Wait a minute, then try again.'
  if (error?.code==='PGRST202' || error?.code==='42883') return 'Source editing requires the source management migration.'
  if (error) return 'The source could not be saved. Check the fields and try again.'
  for (const view of ['sources','signals','competitors'] as const) revalidatePath(workspaceViewPath(wid,view))
  return 'saved'
}

export async function deleteWorkspaceRecord(wid: string, kind: 'project' | 'report' | 'source', id: string, _: string, form: FormData) {
  if (!['project','report','source'].includes(kind) || !z.uuid().safeParse(id).success) notFound()
  const feature = kind === 'project' ? 'projects' : kind === 'source' ? 'listening' : 'reports'
  const destination = kind === 'source' ? 'sources' : feature
  const { db, role } = await requireWorkspaceFeature(wid, feature, 'full')
  if (!sourceAdmins.includes(role)) notFound()

  const confirmation = form.get('confirmation')
  if (typeof confirmation !== 'string' || !confirmation) return 'Reopen the confirmation and try again.'
  const { error } = kind === 'project'
    ? await db.rpc('delete_workspace_project', { wid, pid: id, confirmation })
    : kind === 'source' ? await db.rpc('delete_listening_source', { wid, sid: id, confirmation })
      : await db.rpc('delete_workspace_report', { wid, rid: id, confirmation })
  if (error?.code === '42501') notFound()
  if (error?.code === '23503' && kind === 'project') return 'Move or remove the project’s tasks, sources, and campaigns before deleting it.'
  if (error?.code === '23503' && kind === 'source') return 'This source has evidence or collection history. Disable it under Collection rights to stop collecting.'
  if (error?.code === '23514') return `The ${kind} name has changed. Refresh the page and confirm again.`
  if (error?.code === 'P0002') return `This ${kind} is no longer available.`
  if (error?.code === 'PT429') return 'Too many requests. Wait a minute, then try again.'
  if (error?.code === 'PGRST202' || error?.code === '42883') return `Deleting ${feature} requires the latest database migration.`
  if (error) return `The ${kind} could not be deleted. Try again.`

  revalidatePath('/w/' + wid, 'layout')
  redirect(workspaceViewPath(wid, destination) + '?notice=' + kind + 'Deleted', RedirectType.replace)
}
