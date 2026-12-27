'use server'

import { revalidatePath } from 'next/cache'
import { requireWorkspace } from '@/modules/workspace/session'
import { tooMany } from './access'
import { approvedNumbers } from './meta-connections'

export async function openWhatsApp(wid:string,id:string,phone:string) {
  const {db}=await requireWorkspace(wid)
  const {data,error}=await db.rpc('crm_wa',{wid,cmd:{kind:'open',id,phone}})
  revalidatePath('/w/'+wid,'layout')
  if (error || !data?.phone || !/^\+[1-9]\d{5,14}$/.test(data.phone)) return null
  return 'https://wa.me/'+data.phone.slice(1)
}

export async function changeWhatsApp(wid:string,form:FormData) {
  const {db}=await requireWorkspace(wid)
  const kind=form.get('kind')
  if (kind!=='settings' && kind!=='apply' && kind!=='dismiss') return 'Choose a valid action.'
  const [id,manual]=String(form.get('match') ?? '').split('/')
  let numbers:string[]=[]
  if (kind==='settings') {
    const {data}=await db.rpc('crm_meta_status',{wid})
    if (!data) return 'Could not verify approved numbers. Refresh and try again.'
    try {numbers=approvedNumbers(wid,data)} catch {return 'Check for conflicting numbers in Social sources.'}
  }
  const cmd=kind==='settings' ? {
    kind,mode:form.get('mode'),numbers:numbers.map(id=>({
      id,sent:form.has('sent-'+id),reply:form.has('reply-'+id),
    })),
  } : {kind,receipt:form.get('receipt'),id:id || undefined,manual}
  const {error}=await db.rpc('crm_wa',{wid,cmd})
  if (error?.code==='PT429') return tooMany
  if (error) return error.code==='23514' ? error.message : 'Could not save. Refresh and check your access.'
  revalidatePath('/w/'+wid,'layout')
  return null
}
