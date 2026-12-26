'use client'

import { useActionError } from './feedback'
import { useEffect,useState,useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { MessageCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { openWhatsApp } from './whatsapp-actions'
import { displayTime,type Desk,type Lead,type Save } from './journey'
import s from './sales.module.css'

export function OpenWhatsApp({wid,lead,show,name}:{wid:string;lead:Lead;show:()=>void;name?:string}) {
  const [pending,start]=useTransition()
  const [error,setError]=useActionError()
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
      setError('Could not open WhatsApp. Check ownership, number and contact permission.')
    })
  }
  return <>
    {name ? <Button size="icon" variant="outline" title="WhatsApp" aria-label={'Open WhatsApp with '+name} onClick={launch} disabled={pending}><MessageCircle aria-hidden/></Button>
      : <Button variant="outline" onClick={launch} disabled={pending}><MessageCircle/>{pending?'Checking…':'Open WhatsApp'}</Button>}
    {error && <p role="alert">{error}</p>}
  </>
}

const outcomes={Sent:'Message sent',Reply:'Customer replied','No response':'No response',Failed:'Failed to send'}
export function WhatsAppLog({lead,desk,save}:{lead:Lead;desk:Desk;save:Save}) {
  const policy=desk.whatsapp
  const required=policy?.mode==='required'
  const automatic=policy?.mode==='automatic'
  const [next,setNext]=useState('')
  const [outcome,setOutcome]=useState('')
  const [version,setVersion]=useState(0)
  const router=useRouter()
  useEffect(()=>{
    if (!automatic) return
    const refresh=()=>router.refresh()
    window.addEventListener('focus',refresh)
    return ()=>window.removeEventListener('focus',refresh)
  },[automatic,router])
  const followup=outcome==='Follow-up scheduled' || next==='Follow-up'
  const latest=lead.timeline?.find(e=>e.kind==='whatsapp' && !e.related)
  function reset() {
    setVersion(n=>n+1)
    setNext('')
    setOutcome('')
  }
  return <form className={s.form} key={version} onSubmit={e=>{
    e.preventDefault()
    const data=new FormData(e.currentTarget)
    const due=String(data.get('due') ?? '')
    const selected=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') || outcome
    if (!selected) return
    save({kind:'whatsapp',id:lead.id,phone:lead.contact?.phone,outcome:selected,
      note:data.get('note'),next:followup?'Follow-up':next,due:due || undefined},reset)
  }}>
    {lead.whatsapp_pending_at && <div>
      <strong>Outcome missing · {displayTime(lead.whatsapp_pending_at,desk.zone)}</strong>
      <p>Opening WhatsApp leaves response times unchanged.</p>
      <Button variant="outline" type="button" onClick={()=>save({kind:'whatsapp-dismiss',id:lead.id},reset)}>Dismiss without sending</Button>
    </div>}
    {automatic && <aside>
      <p>Verified tracking applies to approved business numbers. Log missing or unsupported events manually.</p>
      {!policy.sent && <p>Record sends manually.</p>}
      {!policy.reply && <p>Record replies manually.</p>}
      {latest && <small>Latest · {String(latest.event.outcome)} · {displayTime(latest.at,desk.zone)} · {latest.event.verified?'Verified':'Agent reported'}</small>}
    </aside>}
    {required && <label>WhatsApp outcome<select required value={outcome} onChange={e=>setOutcome(e.target.value)}>
      <option value="">Choose outcome</option>
      {Object.entries(outcomes).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      <option>Follow-up scheduled</option>
    </select></label>}
    <label>Note {required?'*':'(optional)'}<textarea name="note" maxLength={3000} required={required}/></label>
    {outcome!=='Follow-up scheduled' && <label>Next action {required?'*':'(optional)'}
      <select value={next} required={required} onChange={e=>setNext(e.target.value)}>
        <option value="">Choose action</option><option>Follow-up</option><option>Call</option>
        <option>Await reply</option><option>Review with manager</option>
      </select></label>}
    {followup && <label>Follow-up time · {desk.zone ?? 'Africa/Cairo'}<input type="datetime-local" required name="due"/></label>}
    {required ? <Button type="submit">Save WhatsApp activity</Button> : <div className={s.actions}>
      {outcome!=='Follow-up scheduled' && Object.entries(outcomes).map(([key,label])=>
        <Button variant="outline" type="submit" value={key} key={key}>{label}</Button>)}
      {outcome==='Follow-up scheduled' ? <>
        <Button type="submit">Save follow-up</Button>
        <Button variant="outline" type="button" onClick={()=>setOutcome('')}>Cancel</Button>
      </> : <Button type="button" variant="outline" onClick={()=>setOutcome('Follow-up scheduled')}>Follow-up scheduled</Button>}
    </div>}
  </form>
}
