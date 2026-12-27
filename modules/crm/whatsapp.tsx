'use client'

import { useActionError } from './feedback'
import { useTransition } from 'react'
import { MessageCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { openWhatsApp } from './whatsapp-actions'
import type { Lead } from './journey'

export const reachable=(phone?:string|null)=>/^\+[1-9]\d{5,14}$/.test(phone ?? '')

/** With `name` it is the small button of a lead row, and the row shows the error on a line of its own. */
export function OpenWhatsApp({wid,lead,show,name,fail}:{wid:string;lead:Lead;show:()=>void;name?:string;fail?:(message?:string)=>void}) {
  const [pending,start]=useTransition()
  const [error,report]=useActionError()
  const setError=fail ?? report
  function launch() {
    const phone=lead.contact?.phone
    if (!phone || pending) return
    setError()
    // Reserve a tab during the gesture. No destination is exposed until authorization succeeds.
    const tab=window.open('about:blank','_blank')
    if (tab) tab.opener=null
    start(async ()=>{
      try {
        const url=await openWhatsApp(wid,lead.id,phone)
        if (url) {
          show()
          if (!tab) window.location.assign(url)
          else if (!tab.closed) tab.location.replace(url)
          return
        }
      } catch { /* Keep the record open on a failed access check. */ }
      tab?.close()
      setError('WhatsApp did not open. This lead may have changed. Refresh the page and try again.')
    })
  }
  return <>
    {name ? <Button size="icon" variant="outline" title="WhatsApp" aria-label={'Open WhatsApp with '+name} onClick={launch} disabled={pending}><MessageCircle aria-hidden/></Button>
      : <Button variant="outline" onClick={launch} disabled={pending}><MessageCircle/>{pending?'Checking…':'WhatsApp'}</Button>}
    {error && <p role="alert" className="action-error">{error}</p>}
  </>
}

export const whatsappResults=[{value:'Sent',label:'Message sent'},{value:'Reply',label:'Customer replied'},{value:'No response',label:'No response'},{value:'Failed',label:'Failed to send'}]
