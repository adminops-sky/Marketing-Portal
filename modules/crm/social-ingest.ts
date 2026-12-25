import 'server-only'
import { serviceDatabase } from '@/lib/supabase'
import { crmMetaApp } from './meta-app'
import { fetchForm, type Delivery } from './social-events'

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
  const {data,error}=await db.rpc('crm_social_receive',{wid,kind:channel,acct:account,payload:item})
  if (error||!data) throw Error('Intake unavailable')
  return data.status
}
