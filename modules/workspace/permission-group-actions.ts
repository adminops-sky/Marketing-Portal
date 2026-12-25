'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import type { PermissionGroup, SectionDecision } from '@/lib/access-contracts'
import type { AdminDuties } from '@/lib/portal-admin-types'
import { requireWorkspaceFeature } from './session'
import { workspaceFeatureKeys } from './features'

const selectionSchema = z.record(z.uuid(), z.number().int().positive())
function selectedGroups(form: FormData) {
  return selectionSchema.safeParse(Object.fromEntries(form.getAll('group').map(value=>{
    const [id,revision] = String(value).split('/')
    return [id,Number(revision)]
  })))
}

const entry = z.object({level:z.enum(['deny','view','editor','full']),blocked:z.array(z.string().max(100)).max(64)})
const permissions = z.partialRecord(z.enum(workspaceFeatureKeys),entry)
const message = (code?:string) => {
  if (code==='PT409') return 'Permissions have changed. Refresh and review the latest settings.'
  if (code==='23505') return 'That group name is already in use.'
  if (code==='23503') return 'Remove the member assignments before archiving this group.'
  if (code==='42501') return 'You no longer have access to change these permission groups.'
  if (code==='PGRST202' || code==='42883') return 'Permission groups require a workspace database update. Contact your portal administrator.'
  if (code==='PT429') return 'Wait a minute before changing access again.'
  return 'Could not apply these settings. Check the selected sections and try again.'
}

async function manager(wid:string) {
  const ctx = await requireWorkspaceFeature(wid,'staff','full')
  return ctx.role==='owner' || ctx.role==='admin' ? ctx.db : null
}

export async function saveGroup(wid:string, target:Pick<PermissionGroup,'id'|'revision'> | null, archive:boolean,
  _previous:string, form:FormData) {
  const db = await manager(wid)
  if (!db) return message('42501')
  const entries = permissions.safeParse(Object.fromEntries(workspaceFeatureKeys.flatMap(key=>{
    const level = form.get(key)
    return level ? [[key,{level,blocked:form.getAll('block-'+key)}]] : []
  })))
  if (!entries.success || (!archive && !Object.keys(entries.data).length)) return 'Choose at least one section.'
  const {error} = await db.rpc('save_permission_group',{
    wid,target:target?.id ?? null,expected:target?.revision ?? null,archive,
    title:String(form.get('name') ?? '').trim(),description:String(form.get('purpose') ?? '').trim(),entries:entries.data,
  })
  if (error) return message(error.code)
  revalidatePath('/w/'+wid,'layout')
  return archive ? '' : 'saved'
}

type Assignment = {error?:string; preview?:SectionDecision[]; selection?:string; saved?:boolean}
export async function changeGroups(wid:string,member:string,previous:Record<string,number>,state:Assignment,form:FormData):Promise<Assignment> {
  const db = await manager(wid)
  if (!db) return {error:message('42501')}
  const parsed = selectedGroups(form)
  if (!parsed.success || !selectionSchema.safeParse(previous).success || !z.uuid().safeParse(member).success) return {error:message()}
  const selection = parsed.data
  const save = form.get('intent')==='save'
  const selected=Object.keys(selection).sort().join(',')
  if (save && (!state?.preview || state.selection!==selected)) {
    return {error:'Group choices changed. Preview the permissions again before saving.'}
  }
  const {data,error} = await db.rpc('member_permission_groups',{wid,member,previous,selection,save})
  if (error) return {error:message(error.code)}
  if (save) revalidatePath('/w/'+wid,'layout')
  return {preview:data,selection:selected,saved:save}
}

export async function saveAdminDuties(wid:string,member:string,expected:AdminDuties,
  _previous:string,form:FormData) {
  const db = await manager(wid)
  if (!db) return message('42501')
  const selection = selectedGroups(form)
  const role = z.string().max(36).safeParse(form.get('role'))
  if (!role.success || !selection.success || !z.uuid().safeParse(member).success) return message()
  const {error} = await db.rpc('save_workspace_admin_assignment',{
    wid,member,role_key:role.data || null,selection:selection.data,expected,
  })
  if (error?.code==='23514') return 'Choose an active role from this workspace.'
  if (error) return message(error.code)
  revalidatePath('/w/'+wid,'layout')
  return 'saved'
}
