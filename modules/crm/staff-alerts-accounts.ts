import 'server-only'
import { z } from 'zod'

const account = z.object({
  wid:z.uuid(),
  email:z.boolean().optional(),
  push:z.boolean().optional(),
  whatsapp:z.object({
    sender:z.string().regex(/^\d+$/),
    version:z.string().regex(/^v\d+\.\d+$/),
    token:z.string().min(1),
    template:z.string().regex(/^[a-z0-9_]+$/),
    language:z.string().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/),
    templateApproved:z.boolean(),
    deliveryVerified:z.boolean(),
    verifiedStaff:z.record(z.uuid(),z.string().regex(/^\+[1-9]\d{7,14}$/)),
  }).optional(),
})
export type Sender = NonNullable<z.infer<typeof account>['whatsapp']>

export function staffAccounts(email:boolean,push:boolean) {
  const available = new Map<string,{channels:string[];sender?:Sender}>()
  const raw = process.env.CRM_STAFF_ALERT_ACCOUNTS
  if (!raw) return available
  try {
    const accounts = z.array(account).parse(JSON.parse(raw))
    const inbound = z.array(z.object({channel:z.string(),account:z.string()}))
      .parse(JSON.parse(process.env.CRM_SOCIAL_CONNECTIONS || '[]'))
    for (const entry of accounts) {
      if (available.has(entry.wid)) throw Error('Ambiguous workspace')
      const channels:string[] = []
      if (entry.email && email) channels.push('email')
      if (entry.push && push) channels.push('push')
      const sender = entry.whatsapp
      if (sender?.templateApproved && sender.deliveryVerified &&
        !inbound.some(a=>a.account===sender.sender && ['whatsapp','ctwa'].includes(a.channel)) &&
        accounts.filter(a=>a.whatsapp?.sender===sender.sender).length===1) {
        const phones = Object.values(sender.verifiedStaff)
        if (new Set(phones).size===phones.length) {
          channels.push(...Object.keys(sender.verifiedStaff).map(id=>'whatsapp/'+id))
          available.set(entry.wid,{channels,sender})
          continue
        }
      }
      available.set(entry.wid,{channels})
    }
  } catch {
    available.clear()
  }
  return available
}

export function sendStaffTemplate(sender:Sender,actor:string,link:string) {
  if (!sender.verifiedStaff[actor] || !sender.deliveryVerified || !sender.templateApproved) return
  return fetch('https://graph.facebook.com/'+sender.version+'/'+sender.sender+'/messages',{
    method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(7000),
    headers:{Authorization:'Bearer '+sender.token,'Content-Type':'application/json'},
    body:JSON.stringify({messaging_product:'whatsapp',type:'template',to:sender.verifiedStaff[actor].slice(1),
      template:{name:sender.template,language:{code:sender.language},
        components:[{type:'body',parameters:[{type:'text',text:link}]}]}}),
  })
}
