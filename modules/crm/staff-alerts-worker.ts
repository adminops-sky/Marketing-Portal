import 'server-only'
import { z } from 'zod'
import { canonicalAppOrigin } from '@/lib/config'
import { serviceDatabase } from '@/lib/supabase'
import { deliverySecret, notificationEmailConfig, webPushConfig } from '@/modules/notifications/delivery-config'
import { pushAddress, sendWebPush } from '@/modules/notifications/web-push'
import { eventNames, type StaffJob } from './staff-alerts-types'
import { sendStaffTemplate, staffAccounts, type Sender } from './staff-alerts-accounts'

async function connections() {
  if (!deliverySecret() || !canonicalAppOrigin()) return new Map<string,{channels:string[];sender?:Sender}>()
  const result=staffAccounts(!!notificationEmailConfig(),!!webPushConfig())
  const accounts=Array.from(result.values()).flatMap(a=>a.sender?[a.sender.sender]:[])
  if (accounts.length) {
    const response=await serviceDatabase()?.rpc('crm_channel_bindings',{accounts,verifier:null})
    for (const entry of result.values()) {
      if (!entry.sender) continue
      if (!response?.data || response.data.some(b=>b.provider==='whatsapp' && b.account===entry.sender?.sender)) {
        entry.channels=entry.channels.filter(c=>!c.startsWith('whatsapp/'))
        delete entry.sender
      }
    }
  }
  return result
}

export async function staffChannels(wid:string,actor:string) {
  const channels = (await connections()).get(wid)?.channels ?? []
  return {email:channels.includes('email'),push:channels.includes('push'),whatsapp:channels.includes('whatsapp/'+actor)}
}

async function deliver(job:StaffJob,sender?:Sender) {
  const link = canonicalAppOrigin()+'/w/'+job.wid+'/crm/alerts'
  const options = {method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(7000)} as const
  if (job.channel==='email') {
    const email = notificationEmailConfig()
    if (email && z.email().safeParse(job.address).success) {
      return fetch('https://api.resend.com/emails',{
        ...options,
        headers:{Authorization:'Bearer '+email.apiKey,'Content-Type':'application/json','Idempotency-Key':'crm-alert/'+job.id},
        body:JSON.stringify({from:email.from,to:[job.address],subject:'CRM · '+eventNames[job.event],
          text:'Open your CRM reminders: '+link}),
      })
    }
  } else if (job.channel==='push') {
    const push = webPushConfig()
    const endpoint = pushAddress(job.address)
    if (push && endpoint) return sendWebPush(endpoint,push,job.id)
  } else if (job.channel==='whatsapp' && sender?.verifiedStaff[job.actor]) {
    return sendStaffTemplate(sender,job.actor,link)
  }
}

export async function deliverStaffAlerts(db:NonNullable<ReturnType<typeof serviceDatabase>>) {
  const accounts = await connections()
  const bindings = Object.fromEntries([...accounts].filter(([,a])=>a.channels.length).map(([wid,a])=>[wid,a.channels]))
  if (!Object.keys(bindings).length) return 0
  // Claim immediately before each request. Never hold a list of pre-authorized recipients.
  let sent = 0
  while (sent<5) {
    const {data:job,error} = await db.rpc('claim_crm_staff_alert',{bindings})
    if (error) throw new Error('Could not read staff reminders')
    if (!job) break
    const response = await deliver(job,accounts.get(job.wid)?.sender).catch(()=>null)
    await response?.body?.cancel().catch(()=>undefined)
    const result = response?.ok ? 'accepted' : !response ? 'unconfirmed' :
      response.status>=500 || response.status===429 ? 'unavailable' : 'rejected'
    const done = await db.rpc('complete_crm_staff_alert',{job:job.id,result})
    if (done.error || !done.data) throw new Error('Could not record staff delivery')
    sent++
  }
  return sent
}
