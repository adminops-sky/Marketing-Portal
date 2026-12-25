'use client'

import { saved, useActionError } from './feedback'
import { useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { channelNames, eventNames, type AlertSettings } from './staff-alerts-types'
import s from './config-editor.module.css'

type Props = {
  data:AlertSettings
  mode:'policy'|'preferences'|'retry'
  save:(cmd:Record<string,unknown>)=>Promise<string|null>
}

export function AlertForm({mode,data,save}:Props) {
  const [pending,start] = useTransition()
  const [error,setError] = useActionError()
  const personal = mode==='preferences'
  const retry = mode==='retry'
  const revision = personal ? data.personalRevision : data.revision
  const selected = personal ? data.preferences : data.policy
  return <form className={s.stack} onChange={()=>setError(null)} onSubmit={event=>{
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setError(null)
    start(async()=>{
      try {
        const message = await save({kind:mode,revision,choices:form.getAll('choices'),consent:form.has('consent')})
        setError(message)
        if (!message) saved(retry?'Retry requested.':'Saved.')
      } catch {
        setError('Could not confirm your change. Refresh to check.')
      }
    })
  }}>
    {retry ? <p>Failed deliveries in the last six hours · {data.failed}.{' '}
      {data.failure==='rejected'?'The provider rejected the last request.':data.failure==='unavailable'?
        'The provider was unavailable.':'Delivery was not confirmed. Retrying could send a duplicate.'}{' '}
      Only active, eligible reminders will be retried.</p> :
      <fieldset key={revision} disabled={pending} className={s.stack}>
        <div className={s.group}>{Object.entries(eventNames).map(([event,name])=>
          <div className={s.item} key={event}>
            <div className={s.row}>
              <span>{name}</span>
              <div className="flex flex-wrap gap-x-4">
                {Object.entries(channelNames).map(([channel,label])=>{
                  const value = event+'.'+channel
                  return <label className={s.check} key={value}>
                    <input name="choices" type="checkbox" aria-label={name+' · '+label}
                      disabled={personal && !data.policy.includes(value)} defaultChecked={selected.includes(value) && (!personal || data.policy.includes(value))}
                      value={value}/>{label}
                  </label>
                })}
              </div>
            </div>
          </div>)}</div>
        {personal && <div>
          <label className={s.check}>
            <input name="consent" type="checkbox" defaultChecked={data.consent}/>
            I agree to receive CRM staff alerts on my verified WhatsApp number.
          </label>
          <p>Clear consent and save to turn off all WhatsApp alerts. Delivery requires an approved template and a verified test delivery.</p>
        </div>}
      </fieldset>}
    <div className={s.footer}>
      {error ? <strong role="alert">{error}</strong> : <p role="status">{pending?'Saving…':''}</p>}
      <Button type="submit" disabled={pending}>{retry?'Retry failed alerts':personal?'Save preferences':'Save workspace channels'}</Button>
    </div>
  </form>
}
