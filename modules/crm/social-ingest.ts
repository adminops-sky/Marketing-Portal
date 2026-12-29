import 'server-only'
import { serviceDatabase } from '@/lib/supabase'
import { crmMetaApp } from './meta-app'
import { retryConnections } from './meta-connections'
import { fetchForm, formListed, type Delivery } from './social-events'

export async function receive({binding,payload}:Delivery,appSecret?:string) {
  const db=serviceDatabase()
  if (!db) throw Error('Database unavailable')
  const {wid,channel,account}=binding
  if (channel==='whatsapp') {
    const result=await db.rpc('crm_wa_event',{wid,number_id:account,payload})
    if (result.error || !result.data) throw Error('Activity unavailable')
    return result.data.status
  }
  const form=channel==='fb_form'||channel==='ig_form'
  const item=form ? await fetchForm({binding,payload},appSecret || (await crmMetaApp()).secret) : payload
  // The database keeps a lead from a form that is not on the list for review, also when the source creates leads by itself.
  const {data,error}=await db.rpc('crm_social_receive',{wid,kind:channel,acct:account,payload:item.form && !formListed(binding,item.form) ? {...item,unlisted:'true'} : item})
  if (error||!data) throw Error('Intake unavailable')
  return data.status
}

// Facebook announces a lead form once. Ask again for the ones it did not hand over the first time.
export async function retryLeadForms(db:NonNullable<ReturnType<typeof serviceDatabase>>) {
  const {data,error}=await db.rpc('claim_crm_form_retries',{})
  if (error) throw Error('Form retries unavailable')
  const results=await Promise.allSettled((data ?? []).map(async ({wid,channel,account,input})=>{
    const payload={...input}
    delete payload.fetchFailed
    const binding=(await retryConnections(account)).find(b=>b.wid===wid && b.channel===channel && b.account===account)
    return binding?.forms?.length ? receive({binding,payload}) : 'off'
  }))
  return results.filter(r=>r.status==='fulfilled' && ['inserted','updated','disputed','review'].includes(r.value)).length
}
