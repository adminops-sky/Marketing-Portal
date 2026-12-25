'use client'

import { saved as confirmSaved, useActionError } from './feedback'
import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import s from './config-editor.module.css'

type Rule = {
  enabled:boolean
  start:'call'|'whatsapp'|'either'
  retry:boolean
  minutes:number
  transfer:boolean
  attempts:number
  review:boolean
  reviewAttempts:number
  stopQualified:boolean
}
export type AutomationState = {
  config:Rule
  version:number
  zone:string
  preview:{label:string;recipient:string;at:string}[]
}

type Props = {
  data:AutomationState
  submitAction:(cmd:Record<string,unknown>)=>Promise<AutomationState|string>
}

export function AutomationForm({data,submitAction}:Props) {
  const [rule,setRule] = useState(data.config)
  const [preview,setPreview] = useState<AutomationState|null>(data)
  const [version,setVersion] = useState(data.version)
  const [pending,start] = useTransition()
  const [error,setError] = useActionError()
  const [saved,setSaved] = useState(false)
  function edit(patch:Partial<Rule>) {
    setRule({...rule,...patch})
    setPreview(null)
    setSaved(false)
    setError('')
  }
  function toggle(key:'retry'|'transfer'|'review'|'stopQualified'|'enabled',label:string) {
    return <label className={s.check}>
      <input type="checkbox" checked={rule[key]} onChange={e=>edit({[key]:e.target.checked})}/>{label}
    </label>
  }
  function number(key:'minutes'|'attempts'|'reviewAttempts',label:string) {
    return <label>{label}<input type="number" min={key==='attempts'?2:1} max={key==='minutes'?2400:20}
      value={rule[key]||''} required onChange={e=>edit({[key]:Number(e.target.value)})}/></label>
  }
  return <form className={s.editor} onSubmit={e=>{
    e.preventDefault()
    if (!rule.retry && !rule.transfer && !rule.review) return setError('Choose at least one action.')
    setError('')
    start(async()=>{
      try {
        const result = await submitAction({kind:preview?'save':'preview',version,config:rule})
        if (typeof result==='string') return setError(result)
        setVersion(result.version)
        setPreview(result)
        setSaved(Boolean(preview))
        if (preview) confirmSaved(rule.enabled?'Sequence enabled.':'Sequence paused.')
      } catch {
        setError('Could not confirm your change. Refresh to check.')
      }
    })
  }}>
    <fieldset disabled={pending} className={s.stack}>
      <div className={s.row}>
        <h3>Unsuccessful contact</h3>
        {toggle('enabled','Enable sequence')}
      </div>
      <FormSelect label="Count unsuccessful attempts" value={rule.start} disabled={pending}
        options={[{value:'call',label:'Calls · No answer'},{value:'whatsapp',label:'WhatsApp · No response'},
          {value:'either',label:'Either recorded outcome'}]}
        onValueChange={start=>edit({start:start as Rule['start']})}/>
      <div className={s.group}>
        <div className={s.item}>
          <div className={s.grid}>
            {toggle('retry','Schedule a retry after the first attempt')}
            {rule.retry && number('minutes','Working minutes until retry')}
          </div>
          <p>An agent’s chosen callback time takes priority. The CRM never sends a customer message.</p>
        </div>
        <div className={s.item}>
          <div className={s.grid}>
            {toggle('transfer','Reassign once')}
            {rule.transfer && number('attempts','Unsuccessful attempts before transfer')}
          </div>
          <p>Choose the eligible teammate with the fewest open leads. A conflict or missing replacement goes to a manager.</p>
        </div>
        <div className={s.item}>
          <div className={s.grid}>
            {toggle('review','Request manager review')}
            {rule.review && number('reviewAttempts',rule.transfer?'Attempts by the new owner':'Attempts before review')}
          </div>
        </div>
      </div>
      <div>
        <h3>Stop conditions</h3>
        <p>Stop on successful contact, a recorded reply, opt-out, manual reassignment or closure.</p>
        {toggle('stopQualified','Also stop when the lead qualifies')}
      </div>
      {preview && <div className={s.stack}>
        <div>
          <h3>Sequence preview</h3>
          <p>Sample dates in {preview.zone}, assuming one unsuccessful attempt every {rule.minutes} working minutes.
            Transfers and reviews depend on recorded attempts.</p>
        </div>
        <ol className={s.group}>{preview.preview.map(step=><li key={step.label} className={s.item}>
          <div className={s.row}><span>{step.label} · {step.recipient}</span>
            <time dateTime={step.at}>{new Date(step.at).toLocaleString('en-GB',{
              timeZone:preview.zone,day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',
            })}</time>
          </div>
        </li>)}</ol>
      </div>}
      <div className={s.footer}>
        {error ? <strong role="alert">{error}</strong> :
          <p>{saved ? 'Current settings are saved.' :
            'Saving replaces pending automation for this workspace. Manual callbacks stay scheduled.'}</p>}
        <Button type="submit" disabled={pending||saved}>{preview?'Save sequence':'Preview sequence'}</Button>
      </div>
    </fieldset>
  </form>
}
