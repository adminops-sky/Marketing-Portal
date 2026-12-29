'use server'

import { requireWorkspace, requireWorkspaceFeature } from './session'

// Retain the signed-in user's RLS client even for the platform workspace switcher.
export async function directoryOptions(wid:string, scope:'projects'|'campaigns'|'sources'|'workspaces', term:string, page:number) {
  if (typeof term!=='string' || term.length>100 || !Number.isSafeInteger(page) || page<1 || page>99999 ||
    !['projects','campaigns','sources','workspaces'].includes(scope)) return null
  const ctx = scope==='workspaces' ? await requireWorkspace(wid)
    : await requireWorkspaceFeature(wid,scope==='sources' ? 'listening' : scope)
  const query = scope==='projects' || scope==='campaigns' ? ctx.db.from(scope).select('id,name').eq('workspace_id',wid)
    : scope==='sources' ? ctx.db.from('sources').select('id,name').eq('workspace_id',wid).neq('listening_purpose','competitor')
    : ctx.db.from('workspaces').select('id,name')
  const needle = term.trim().replace(/[\\%_]/g,ch=>'\\'+ch)
  if (needle) query.ilike('name','%'+needle+'%')
  const size=100
  const {data,error}=await query.order('name').order('id').range((page-1)*size,page*size)
    .abortSignal(AbortSignal.timeout(8000))
  if (error?.code==='PGRST103') return {rows:[],more:false}
  if (error) return null
  return {rows:data.slice(0,size),more:data.length>size}
}
