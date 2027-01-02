'use server'

import { revalidatePath } from 'next/cache'
import { notFound } from 'next/navigation'
import { eachRecord, inOneRequest, type BulkRow } from '@/lib/bulk'
import { requireWorkspace } from '@/modules/workspace/session'
import { crmAccess, tooMany } from './access'
import { openStages } from './deal-stages'
import { leadChanged } from './journey'
import { canRecycle } from './pages'
import type { Change } from './roles'
import type { Filter } from './filters'

export async function saveAccess(wid: string, expected: string, change: Change) {
  const ctx = await requireWorkspace(wid)
  const { viewer } = await crmAccess(ctx)
  if (!viewer?.permissions.includes('roles')) return 'You no longer have access to CRM settings.'
  const { error } = await ctx.db.rpc('crm_update', { wid, expected, change })
  if (error) {
    if (error.code === 'PT429') return tooMany
    if (error.code === 'PT409') return 'Access changed while you were editing. Reload to review the latest settings.'
    if (error.code === '23505') return 'A '+change.kind+' already uses this name.'
    if (error.code === '23503') return 'This team is still in use. First move its people, the teams under it, its clients, its leads, targets and assignment rules. Leads under Deleted leads count too. Restore them before you move them.'
    if (error.code === 'P0002') return 'This team was removed. Refresh to see the current list.'
    if (change.kind === 'team') return 'Could not save. Use a team name of up to 50 characters without commas.'
    if (error.code === '42501') return 'Access denied. Refresh to check your current permissions.'
    return 'Could not save. Check the name, teams and permissions.'
  }
  revalidatePath('/w/' + wid, 'layout')
  return null
}

export async function saveJourney(wid: string, token: string, cmd: import('./journey').Command) {
  const ctx = await requireWorkspace(wid)
  const { data, error } = await ctx.db.rpc('crm_command', { wid, token, cmd })
  if (error) return { error:journeyError(error) }
  revalidatePath('/w/' + wid, 'layout')
  return { id:data?.id, joined:data?.joined }
}

function journeyError(error:{code:string;message:string}) {
  if (error.code === '42501') return 'This was not saved. You can no longer change this lead, or you cannot use the chosen owner or client. Refresh the page and choose again.'
  if (error.code === 'PT429') return tooMany
  if (error.code === 'PT409') return error.message.startsWith('This lead changed') ? leadChanged
    : ['This review has already changed','Routing changed. Refresh reviews.'].includes(error.message) ? 'This request has changed. Refresh to check the latest decision.'
    : 'Workflow settings changed. Refresh before publishing.'
  if (error.code === '23514' && !error.message.includes('constraint') && error.message !== 'check_violation')
    return error.message
  return 'Could not save. Check the required details and try again.'
}

/** A lead that waits for a decision has its request as `version`. It is given away by deciding that request. */
export async function saveJourneys(wid:string, cmd:import('./journey').Command, rows:BulkRow[]) {
  if (!['transfer','move','rating','tags'].includes(cmd?.kind)) notFound()
  const {db}=await requireWorkspace(wid)
  const result=await inOneRequest(rows,picked=>db.rpc('crm_commands',{wid,cmds:picked.map(({id,version})=>cmd.kind==='transfer' && version
    ? {...cmd,kind:'resolve',decision:'approve',id:version} : {...cmd,id})}),journeyError)
  revalidatePath('/w/' + wid, 'layout')
  return result
}

/** Moves deals to an open stage. `leads` holds the lead of each deal. Winning and losing need an answer, so they happen on the deal itself. */
export async function moveDeals(wid:string,leads:Record<string,string>,rows:BulkRow[],stage:string) {
  if (!openStages.some(item=>item.id===stage)) notFound()
  const {db}=await requireWorkspace(wid)
  const result=await inOneRequest(rows,picked=>db.rpc('crm_commands',{wid,cmds:picked.map(({id})=>({kind:'deal',id:leads[id],deal:id,stage}))}),journeyError)
  revalidatePath('/w/' + wid, 'layout')
  return result
}

/** The number of one lead or waiting inquiry. The database checks the access, logs who asked and allows 100 a day. */
export async function showPhone(wid:string,kind:'lead'|'review'|'form',record:string):Promise<{phone:string}|{error:string}> {
  const {db}=await requireWorkspace(wid)
  const {data,error}=await db.rpc('crm_phone',{wid,kind,record})
  if (error) return {error:error.code==='PT429' ? 'You opened 100 phone numbers today, which is the daily limit. You can open more tomorrow.'
    : 'Could not show the number. Refresh to check your access.'}
  return {phone:data}
}

export async function exportInquiries(wid:string,ids:string[]) {
  if (!Array.isArray(ids) || !ids.length || ids.some(id=>typeof id!=='string')) return null
  const {db}=await requireWorkspace(wid)
  const {data,error}=await db.rpc('crm_export_leads',{wid,ids})
  if (error?.code==='PT429') return 'Too many exports. Wait a minute and try again.'
  return error || data?.length!==ids.length ? null : data
}

export async function changeLeadState(wid:string,id:string,deletedAt:string|null) {
  const ctx=await requireWorkspace(wid)
  const {viewer}=await crmAccess(ctx)
  if (!viewer || !canRecycle(viewer)) return 'Your role cannot manage deleted leads.'
  const cmd=deletedAt===null ? {kind:'delete',id} : {kind:'restore',id,deletedAt}
  const {data,error}=await ctx.db.rpc('crm_recycle',{wid,cmd})
  if (error || !data || !('id' in data) || data.id!==id) {
    if (error?.code==='PT429') return tooMany
    if (error?.code==='PT409') return 'This lead changed. Refresh the list and try again.'
    if (error?.code==='42501') return 'You no longer have access to this lead.'
    return 'Could not update this lead. Refresh and try again.'
  }
  revalidatePath('/w/'+wid,'layout')
  return ''
}

export async function changeLeadStates(wid:string,restore:boolean,rows:BulkRow[]) {
  const ctx=await requireWorkspace(wid)
  const {viewer}=await crmAccess(ctx)
  if (!viewer || !canRecycle(viewer)) notFound()
  const result=await eachRecord(rows,async({id,version})=>{
    const {data,error}=await ctx.db.rpc('crm_recycle',{wid,cmd:restore ? {kind:'restore',id,deletedAt:version ?? ''} : {kind:'delete',id}})
    return error ?? (data && 'id' in data && data.id===id ? null : {code:'P0002'})
  },{PT409:'It changed since you opened this page. Refresh the list first.'})
  revalidatePath('/w/'+wid,'layout')
  return result
}

export async function saveTarget(wid:string,cmd:{kind:'save';period:string;on:string;measure:string;amount:string;owner?:string;team?:string;currency?:string;note?:string}|{kind:'delete';id:string}) {
  const {db}=await requireWorkspace(wid)
  const {error}=await db.rpc('crm_targets',{wid,cmd})
  if (error?.code==='PT429') return tooMany
  if (error) return error.code==='42501' ? 'You can no longer change this target. Refresh to check your access.' : 'Could not save this target. Check the amount, the currency and the note.'
  revalidatePath('/w/'+wid,'layout')
  return ''
}

export async function saveFilter(wid:string,cmd:{kind:'save';page:string;name:string;filter:Filter}|{kind:'delete';id:string}) {
  const {db}=await requireWorkspace(wid)
  const {error}=await db.rpc('crm_saved',{wid,cmd})
  if (error?.code==='PT429') return tooMany
  if (error) return error.message.startsWith('Delete a saved filter') ? error.message : 'Could not save this filter. Check the name and try again.'
  revalidatePath('/w/'+wid,'layout')
  return ''
}
