import 'server-only'
import { z } from 'zod'
import { sources, type Channel } from './social-types.ts'

const binding=z.object({
  wid:z.uuid(),channel:z.enum(Object.keys(sources) as Channel[]).or(z.literal('whatsapp')),
  account:z.string().regex(/^\d{1,80}$/),forms:z.array(z.string().regex(/^\d{1,80}$/)).optional(),
  token:z.string().min(20).optional(),
})
export type Binding=z.infer<typeof binding>
export function staffNumbers() {
  const staff=z.array(z.object({whatsapp:z.object({sender:z.string()}).optional()})).parse(JSON.parse(process.env.CRM_STAFF_ALERT_ACCOUNTS || '[]'))
  return staff.flatMap(a=>a.whatsapp?[a.whatsapp.sender]:[])
}
export function connections(raw=process.env.CRM_SOCIAL_CONNECTIONS):Binding[] {
  const list=z.array(binding).parse(JSON.parse(raw || '[]'))
  const staff=staffNumbers()
  const used=new Set<string>()
  function claim(key:string) {
    if (used.has(key)) throw Error('Ambiguous source binding')
    used.add(key)
  }
  for (const b of list) {
    claim(b.channel+':'+b.account)
    if (b.channel==='google'||b.channel==='tiktok') {
      if (!b.token) throw Error('Missing form secret')
      claim('secret:'+b.token)
    }
    if (b.channel==='fb_form'||b.channel==='ig_form') {
      if (!b.forms?.length || !b.token) throw Error('Missing form ID or page token')
      for (const form of b.forms) claim('meta:'+b.account+':'+form)
    }
    if (b.channel==='whatsapp'||b.channel==='ctwa') {
      if (staff.includes(b.account)) throw Error('Staff alerts require a dedicated number')
      if (list.some(o=>o.account===b.account && (o.channel==='whatsapp'||o.channel==='ctwa') && o.wid!==b.wid))
        throw Error('Conflicting number bindings')
    }
  }
  return list
}
