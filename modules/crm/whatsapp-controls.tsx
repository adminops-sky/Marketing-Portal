'use client'

import { saved, useActionError } from './feedback'
import Link from 'next/link'
import { useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { displayTime } from './journey'
import { changeWhatsApp } from './whatsapp-actions'
import type { WhatsAppData } from './whatsapp-settings'
import s from './sales.module.css'

export function WhatsAppControls({wid,data}:{wid:string;data:WhatsAppData}) {
  const [notice,setNotice]=useActionError()
  const [pending,start]=useTransition()
  function submit(form:FormData) {
    start(async ()=>{
      try {
        const error=await changeWhatsApp(wid,form)
        setNotice(error)
        if (!error) saved('Saved.')
      }
      catch {setNotice('Could not confirm the change. Refresh and try again.')}
    })
  }
  return <section className={s.desk}>
    <form className={s.form+' panel p-5 max-w-3xl'} action={submit}>
      <fieldset disabled={pending}>
        <label>Tracking mode<select name="mode" defaultValue={data.mode}>
          <option value="manual">One-click manual logging</option>
          <option value="required">Require notes and next step</option>
          <option value="automatic" disabled={!data.numbers.length}>Verified with manual fallback</option>
        </select></label>
        <small>Agents send messages in WhatsApp. Only recorded outcomes count toward response times.</small>
        <h2>Approved business numbers</h2>
        <Link className="underline" href={'/w/'+wid+'/crm/social#whatsapp'}>Manage WhatsApp numbers</Link>
        {data.numbers.length ? <>
          <p>Confirm each event with a test contact before enabling automatic tracking. Agents can log missing events manually.</p>
          {data.numbers.map(n=><fieldset key={n.id}>
            <legend>{n.label || 'Phone number ID'} · {n.id}</legend>
            <small>{data.health?.[n.id] ?
              'Last received '+displayTime(data.health[n.id].last)+' Cairo · '+data.health[n.id].pending+' awaiting review' :
              'No activity received'}</small>
            <div className={s.actions}>
              <label className={s.check}><input type="checkbox" name={'sent-'+n.id} defaultChecked={n.sent}/>Send event verified</label>
              <label className={s.check}><input type="checkbox" name={'reply-'+n.id} defaultChecked={n.reply}/>Reply event verified</label>
            </div>
          </fieldset>)}
        </> : <p>No number is connected. Connect a business number in Social sources or use manual logging.</p>}
        <Button type="submit" name="kind" value="settings">Save tracking settings</Button>
      </fieldset>
    </form>
    <p role="status" className={s.status}>{pending ? 'Saving…' : notice}</p>
    {!!data.reviews.length && <div className="panel p-5">
      <h2>Unmatched events</h2>
      <p>Check the event against the inquiry timeline before recording it. Times are in Cairo.</p>
      {data.reviews.map(event=><form action={submit} key={event.id} className={s.form+' '+s.task}>
        <fieldset disabled={pending}>
          <legend>{event.outcome==='Sent' ? 'Message sent' : 'Customer replied'} · {displayTime(event.at)} · ID {event.number}</legend>
          <input type="hidden" name="receipt" value={event.id}/>
          {!!event.candidates.length ? <label>Inquiry or existing activity
            <select name="match" required defaultValue="">
              <option value="">Select a match</option>
              {event.candidates.map(c=><optgroup key={c.id} label={c.label}>
                {c.reports.map(r=><option key={r.id} value={c.id+'/'+r.id}>Confirm report · {displayTime(r.at)} · {c.label}</option>)}
                <option value={c.id}>Record new activity · {c.label}</option>
              </optgroup>)}
            </select>
          </label> : <p>No eligible open inquiry. Check the contact and assignment.</p>}
          <div className={s.actions}>
            {!!event.candidates.length && <Button type="submit" name="kind" value="apply">Apply match</Button>}
            <Button type="submit" name="kind" value="dismiss" variant="outline" formNoValidate>Dismiss event</Button>
          </div>
        </fieldset>
      </form>)}
    </div>}
  </section>
}
