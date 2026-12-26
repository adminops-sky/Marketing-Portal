'use server'

import { revalidatePath } from 'next/cache'
import { notFound } from 'next/navigation'
import { eachRecord, type BulkRow } from '@/lib/bulk'
import { requireWorkspace } from '@/modules/workspace/session'
import { crmAccess } from './access'
import type { Change } from './roles'
import type { Filter } from './filters'

export async function saveAccess(wid: string, expected: string, change: Change) {
  const ctx = await requireWorkspace(wid)
  const { viewer } = await crmAccess(ctx)
  if (viewer?.code !== 'crm_admin') return 'You no longer have access to CRM settings.'
  const { error } = await ctx.db.rpc('crm_update', { wid, expected, change })
  if (error) {
    if (error.code === 'PT409') return 'Access changed while you were editing. Reload to review the latest settings.'
    if (error.code === '23505') return 'A role already uses this name.'
    if (error.code === '42501') return 'Access denied. Refresh to check your current permissions.'
    return 'Could not save. Check the name, teams and permissions.'
  }
  revalidatePath('/w/' + wid, 'layout')
  return null
}

export async function changeQueue(wid: string, lead: string, action: 'claim' | 'release') {
  const ctx = await requireWorkspace(wid)
  const { data, error } = await ctx.db.rpc('crm_queue_action', { wid, lead, action })
  revalidatePath('/w/' + wid, 'layout')
  if (error) return 'Could not update the queue. Refresh and try again.'
  return data ? null : 'This lead is no longer available.'
}

export async function saveJourney(wid: string, token: string, cmd: import('./journey').Command) {
  const ctx = await requireWorkspace(wid)
  const { data, error } = await ctx.db.rpc('crm_command', { wid, token, cmd })
  if (error) return { error:journeyError(error) }
  revalidatePath('/w/' + wid, 'layout')
  return { id:data?.id }
}

function journeyError(error:{code:string;message:string}) {
  if (error.code === '42501') return 'Access changed or the selected owner is ineligible. Check the CRM role and group.'
  if (error.code === 'PT409') return 'Workflow settings changed. Refresh before publishing.'
  if (error.code === '23514' && !error.message.includes('constraint') && error.message !== 'check_violation')
    return error.message
  return 'Could not save. Check the required details and try again.'
}

export async function saveJourneys(wid:string, cmd:import('./journey').Command, rows:BulkRow[]) {
  if (!['transfer','move'].includes(cmd?.kind)) notFound()
  const {db}=await requireWorkspace(wid)
  const why:Record<string,string>={}
  const result=await eachRecord(rows,async({id})=>{
    const {error}=await db.rpc('crm_command',{wid,token:crypto.randomUUID(),cmd:{...cmd,id}})
    if (error) why[error.code] ??= journeyError(error)
    return error?.code
  },why)
  revalidatePath('/w/' + wid, 'layout')
  return result
}

export async function exportInquiries(wid:string,ids:string[]) {
  if (!Array.isArray(ids) || !ids.length || ids.some(id=>typeof id!=='string')) return null
  const {db}=await requireWorkspace(wid)
  const {data,error}=await db.rpc('crm_export_leads',{wid,ids})
  return error || data?.length!==ids.length ? null : data
}

export async function reminderCount(wid:string) {
  const {db}=await requireWorkspace(wid)
  const {data,error}=await db.rpc('crm_staff_alerts',{wid,cmd:{kind:'read'}})
  if (error || !data) return null
  return Object.values(data.active).reduce((sum,n)=>sum+n,0)
}

export async function changeLeadState(wid:string,id:string,deletedAt:string|null) {
  const ctx=await requireWorkspace(wid)
  const {pages}=await crmAccess(ctx)
  if (!pages.includes('crmDeleted')) return 'Your role cannot manage deleted leads.'
  const cmd=deletedAt===null ? {kind:'delete',id} : {kind:'restore',id,deletedAt}
  const {data,error}=await ctx.db.rpc('crm_recycle',{wid,cmd})
  if (error || !data || !('id' in data) || data.id!==id) {
    if (error?.code==='PT409') return 'This lead changed. Refresh the list and try again.'
    if (error?.code==='42501') return 'You no longer have access to this lead.'
    return 'Could not update this lead. Refresh and try again.'
  }
  revalidatePath('/w/'+wid,'layout')
  return ''
}

export async function changeLeadStates(wid:string,restore:boolean,rows:BulkRow[]) {
  const ctx=await requireWorkspace(wid)
  const {pages}=await crmAccess(ctx)
  if (!pages.includes('crmDeleted')) notFound()
  const result=await eachRecord(rows,async({id,version})=>{
    const {data,error}=await ctx.db.rpc('crm_recycle',{wid,cmd:restore ? {kind:'restore',id,deletedAt:version ?? ''} : {kind:'delete',id}})
    return error?.code ?? (data && 'id' in data && data.id===id ? undefined : 'P0002')
  },{PT409:'It changed since you opened this page. Refresh the list first.'})
  revalidatePath('/w/'+wid,'layout')
  return result
}

export async function saveTarget(wid:string,cmd:{kind:'save';month:string;measure:string;amount:string;owner?:string;team?:string;currency?:string}|{kind:'delete';id:string}) {
  const {db}=await requireWorkspace(wid)
  const {error}=await db.rpc('crm_targets',{wid,cmd})
  if (error) return error.code==='42501' ? 'You can no longer change this target. Refresh to check your access.' : 'Could not save this target. Check the amount and currency.'
  revalidatePath('/w/'+wid,'layout')
  return ''
}

export async function saveFilter(wid:string,cmd:{kind:'save';page:string;name:string;filter:Filter}|{kind:'delete';id:string}) {
  const {db}=await requireWorkspace(wid)
  const {error}=await db.rpc('crm_saved',{wid,cmd})
  if (error) return error.message.startsWith('Delete a saved filter') ? error.message : 'Could not save this filter. Check the name and try again.'
  revalidatePath('/w/'+wid,'layout')
  return ''
}
