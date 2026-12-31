'use server'

import { revalidatePath } from 'next/cache'
import { notFound, redirect, RedirectType } from 'next/navigation'
import { z } from 'zod'
import { notices } from '@/components/fields'
import { actionBlocked, listeningPurposes, listeningRoles, managers, sourceAdmins } from './contracts'
import { campaignInput, projectInput, reportInput } from './inputs'
import { collectionPlatforms, validateReference } from '@/modules/listening/scrapecreators'
import { workspaceViewPath } from './navigation'
import { requireWorkspace, requireWorkspaceFeature } from './session'

const sections = { project: 'projects', campaign: 'campaigns', source: 'listening', report: 'reports' } as const
const sourceInput = z.object({
  platform: z.enum(collectionPlatforms), name: z.string().trim().min(1).max(100), reference: z.string().max(100), project_id: z.uuid(),
  provider: z.enum(['scrapecreators','creatorcrawl']).default('creatorcrawl'),
  listening_purpose: z.enum(Object.keys(listeningPurposes) as (keyof typeof listeningPurposes)[]).default('community'),
  brand_name: z.string().trim().max(100).default(''),
})

/** Adds one record and opens its list. A refusal returns its reason instead, so the form keeps what was typed. */
export async function addWorkspaceRecord(wid: string, kind: keyof typeof sections, _: string, form: FormData): Promise<string> {
  if (!Object.hasOwn(sections, kind)) notFound()
  const { db, role, sectionLevels, listeningWrite } = await requireWorkspace(wid)
  const allowed = kind === 'project' || kind === 'campaign' ? managers.includes(role) : listeningWrite && listeningRoles.includes(role)
  if (!allowed || sectionLevels[sections[kind]] === 'view') return notices.permission
  const budget = await db.rpc('take_workspace_budget', { wid, operation_name: 'mutation' })
  if (budget.error) return notices.server
  if (!budget.data) return notices.rate

  const fields = Object.fromEntries(form)
  let error: { code: string; message: string } | null
  switch (kind) {
    case 'project': {
      const input = projectInput.safeParse(fields)
      if (!input.success) return input.error.issues[0].message
      ;({ error } = await db.from('projects').insert({ workspace_id: wid, ...input.data }))
      break
    }
    case 'campaign': {
      const input = campaignInput.safeParse(fields)
      if (!input.success) return input.error.issues[0].message
      ;({ error } = await db.from('campaigns').insert({ workspace_id: wid, ...input.data }))
      break
    }
    case 'source': {
      const input = sourceInput.safeParse(fields)
      if (!input.success) return 'Choose a project and enter a source name.'
      const { platform, listening_purpose, brand_name } = input.data
      if (listening_purpose !== 'community' && !brand_name) return 'Enter the brand name of the client or competitor.'
      let reference: string
      try { reference = validateReference(platform, input.data.reference) } catch (refused) { return (refused as Error).message }
      const provider = platform.startsWith('tiktok') ? 'creatorcrawl' : input.data.provider
      ;({ error } = await db.from('sources').insert({ ...input.data, reference, provider, workspace_id: wid }))
      break
    }
    case 'report': {
      const input = reportInput.safeParse(fields)
      if (!input.success) return input.error.issues[0].message
      ;({ error } = await db.rpc('create_report', { wid, label: input.data.title, first_day: input.data.period_start, last_day: input.data.period_end }))
      break
    }
  }
  if (error) {
    const reasons: Record<string, string> = {
      '23505': kind === 'source' ? 'This page, group or search word is already registered for this provider and project.' : notices.duplicate,
      // The role was checked above, so what is left is a block for this person or the client of the project.
      '42501': actionBlocked(error) ? notices.actionBlocked : kind === 'source' ? notices.sourceClient : notices.permission,
      PT429: notices.rate, '23514': notices.state, '23503': notices.reference, PGRST202: notices.migration, '42883': notices.migration,
    }
    if (!reasons[error.code]) console.error('Workspace record was not added', { kind, code: error.code })
    return reasons[error.code] ?? notices.server
  }
  revalidatePath('/w/' + wid, 'layout')
  redirect(workspaceViewPath(wid, kind === 'source' ? 'sources' : sections[kind]) + '?notice=saved')
}

/** `shown` is the client the form opened with. */
export async function editWorkspaceProject(wid: string, pid: string, shown: string | null, _: string, form: FormData) {
  const { db, role } = await requireWorkspaceFeature(wid, 'projects', 'editor')
  if (!sourceAdmins.includes(role) || !z.uuid().safeParse(pid).success) notFound()

  const input = projectInput.safeParse(Object.fromEntries(form))
  if (!input.success) return 'Check the project name, client, and description.'
  const { name, client_id: client, description } = input.data
  // The old brand text is not on the form, but the database call replaces it.
  const old = await db.from('projects').select('brand').eq('workspace_id', wid).eq('id', pid).maybeSingle()
  if (old.error) return 'The project could not be saved. Try again.'
  if (!old.data) return 'This project is no longer available.'
  const { error } = await db.rpc('update_workspace_project', {
    wid, pid, label: name, brand_name: old.data.brand, details: description,
  })
  if (error?.code === '42501') notFound()
  if (error?.code === 'P0002') return 'This project is no longer available.'
  if (error?.code === 'PT429') return 'Too many requests. Wait a minute, then try again.'
  if (error?.code === 'PGRST202' || error?.code === '42883') return 'Editing projects requires the latest database migration.'
  if (error) return 'The project could not be saved. Try again.'
  revalidatePath('/w/' + wid, 'layout')
  // Without clients to choose from the form has no such field, and the project keeps its client.
  if (form.has('client_id') && client !== shown) {
    const link = await db.rpc('link_client', { wid, kind: 'project', record: pid, client })
    if (link.error) return 'The name and description are saved, but the client is not. ' + ({
      P0002: 'This client has ended or is no longer available. Choose another one.',
      '42501': 'You cannot change the client of this project.', PT429: 'Too many requests. Wait a minute, then try again.',
    }[link.error.code] ?? 'Choose it again and save.')
  }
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
  if (!network.success || !input.success) return 'Check the source name, purpose, and reference or search word.'
  if (input.data.purpose !== 'community' && !input.data.brand) return 'Enter the brand name of the client or competitor.'
  let reference
  const word = network.data === 'tiktok_search'
  try { reference = validateReference(network.data,input.data.reference) }
  catch (refused) { return (refused as Error).message }
  const {error} = await db.rpc('update_listening_source',{
    wid,sid,label:input.data.name,target_reference:reference,purpose:input.data.purpose,brand:input.data.brand,
  })
  if (error?.code==='42501') notFound()
  if (error?.code==='P0002') return 'This source is no longer available.'
  if (error?.code==='PT409') return word ? 'This word was searched already, so it cannot change. Disable this source and register the new word.'
    : 'Keep the public reference for this source or register a separate source for the new reference.'
  if (error?.code==='23505') return `That ${word ? 'search word' : 'reference'} is already registered for this provider and project.`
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
  if (error?.code === '23503' && kind === 'project') return 'This project still has tasks or listening sources, or a campaign that has leads or waiting inquiries, or that you may not delete. Delete the tasks and sources first, and dismiss the new inquiries under Needs review that are not leads. A source that has collected posts and a campaign with leads or repeat inquiries cannot be deleted, so their project stays.'
  if (error?.code === '23503' && kind === 'source') return 'This source has evidence or collection history. Disable it under Collection rights to stop collecting.'
  if (error?.code === '23514') return `The ${kind} name has changed. Refresh the page and confirm again.`
  if (error?.code === 'P0002') return `This ${kind} is no longer available.`
  if (error?.code === 'PT429') return 'Too many requests. Wait a minute, then try again.'
  if (error?.code === 'PGRST202' || error?.code === '42883') return `Deleting ${feature} requires the latest database migration.`
  if (error) return `The ${kind} could not be deleted. Try again.`

  revalidatePath('/w/' + wid, 'layout')
  redirect(workspaceViewPath(wid, destination) + '?notice=' + kind + 'Deleted', RedirectType.replace)
}
