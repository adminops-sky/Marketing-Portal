import 'server-only'
import type { serviceDatabase } from '@/lib/supabase'
import { configured, sendConversion, unseal } from './meta-events'

export async function deliverMetaConversions(db:NonNullable<ReturnType<typeof serviceDatabase>>) {
  if (process.env.CRM_META_CONVERSIONS_ENABLED!=='true' || !configured()) return 0
  let sent=0
  for (let n=0;n<5;n++) {
    const {data:job,error}=await db.rpc('claim_crm_conversion',{})
    if (error) throw Error('Conversion queue unavailable')
    if (!job) break
    let result='failed'
    try {
      result=await sendConversion(job,unseal(job.wid,job.account,'dataset',job.secret))
    } catch { /* Never log credentials or provider response bodies. */ }
    const ack=await db.rpc('complete_crm_conversion',{job:job.id,lease:job.lease,result})
    if (ack.error) throw Error('Conversion receipt unavailable')
    if (result==='sent' && ack.data) sent++
  }
  return sent
}
