'use client'

import { saved, useActionError } from './feedback'
import { CrmSummary } from './disclosure'
import { useState, useTransition } from 'react'
import Link from 'next/link'
import { Check, Copy as CopyIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { intakeAction } from './intake-actions'
import { displayTime } from './journey'
import { PhoneNumber } from './phone-number'
import type { Dispute, IntakeData } from './intake-types'
import s from './config-editor.module.css'

type Send = (command:Record<string,unknown>,message:string)=>void
const mappingKeys=['ref','name','phone','interest','campaign','form','ad','landingPage','received','optOut','fields']

function Match({wid,entry,send,data}:{wid:string;entry:Dispute;send:Send;data:IntakeData}) {
  const {policy}=data
  const [selected,select]=useState(entry.candidates[0]?.id)
  const [owner,setOwner]=useState('')
  const [team,setTeam]=useState('')
  const agent=data.staff.find(m=>m.id===owner)
  const teams=agent?.teams.length ? agent.teams : ['General']
  const existing=entry.candidates.find(c=>c.id===selected)
  const incoming=entry.input
  const canLink=existing && !existing.closed && policy.mode!=='separate' &&
    (policy.mode==='active' || incoming.interest?.toLowerCase()===existing.interest?.toLowerCase()) &&
    Math.abs(Date.parse(incoming.received ?? entry.created_at)-Date.parse(existing.at))<=policy.days*86400000
  function resolve(decision:string) {
    send({kind:'match',id:entry.id,decision,lead:selected,...(decision==='link' && agent && {owner,team:team || teams[0]})},'Match decision saved.')
  }
  return <article className={s.editor}>
    <div className={s.stack}>
      <div className={s.row}><h2>{entry.reason}</h2><small>{displayTime(entry.created_at)} · {entry.historical?'Historical':'Live'}</small></div>
      <div className={s.grid} style={{alignItems:'start'}}>
        <div className={s.stack}>
          <h3>Incoming inquiry</h3>
          <div><strong>{incoming.name}</strong><div><PhoneNumber wid={wid} kind="review" id={entry.id} contact={incoming} name={incoming.name || 'the incoming inquiry'}/></div></div>
          <div>{incoming.interest}<p>{entry.source} · {entry.account} · {incoming.ref || 'No reference'}</p></div>
          {incoming.campaign && <p>{incoming.campaign}</p>}
          {incoming.note && <p>{incoming.note}</p>}
        </div>
        {existing && <div className={s.stack}>
          <h3>Existing inquiry</h3>
          <label>Compare with<select value={selected} onChange={e=>select(e.target.value)}>
            {entry.candidates.map(c=><option key={c.id} value={c.id}>{c.name} · {c.interest}</option>)}
          </select></label>
          <div><PhoneNumber wid={wid} id={existing.id} contact={existing} name={existing.name}/>
            {existing.same && <p>Same number as the incoming inquiry</p>}<p>{existing.source} · {existing.owner || 'Unassigned'} · {existing.closed || 'Open'}</p></div>
          <Link className="underline underline-offset-4" href={'/w/'+wid+'/crm/leads?lead='+selected}>View record and timeline</Link>
          {canLink && <label>Owner after linking<select value={owner} onChange={e=>{setOwner(e.target.value);setTeam('')}}>
            <option value="">Keep {existing.owner || 'unassigned'}</option>
            {data.staff.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
          </select></label>}
          {canLink && agent && <label>Group<select value={team || teams[0]} onChange={e=>setTeam(e.target.value)}>
            {teams.map(name=><option key={name}>{name}</option>)}
          </select></label>}
        </div>}
      </div>
      <div className={s.footer}>
        <p>{canLink?'If this is the same request, link it. The campaign stays the same'+(agent ? ' and '+agent.name+' becomes the owner.' : ', and so does the owner.'):
          existing?'Confirm identity before creating another inquiry for this contact.':'Verify the submission before creating a separate contact.'}</p>
        <div className="flex flex-wrap gap-2">
          {canLink && <Button onClick={()=>resolve('link')} variant="outline">{agent ? 'Link and assign to '+agent.name : 'Link to active inquiry'}</Button>}
          {existing && <Button onClick={()=>resolve('new')} variant="outline">New inquiry for contact</Button>}
          <Button onClick={()=>resolve('separate')}>Create separate contact</Button>
        </div>
      </div>
    </div>
  </article>
}

function Copy({label,value}:{label:string;value:string}) {
  const [result,setResult]=useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(value==='/api/crm/intake'?new URL(value,window.location.origin).href:value)
      setResult('Copied')
      saved('Copied '+label+'.')
    } catch { setResult('Select and copy the text manually.') }
  }
  return <div className={s.row}>
    <Button type="button" variant="outline" size="sm" onClick={copy}>
      {result==='Copied'?<Check aria-hidden/>:<CopyIcon aria-hidden/>}Copy {label}
    </Button>
    {result && result!=='Copied' && <small role="alert">{result}</small>}
  </div>
}

const fieldLabels:Record<string,string>={
  ref:'Submission ID',name:'Contact name',phone:'Phone',interest:'Interest',campaign:'Campaign',
  form:'Form ID',ad:'Ad ID',landingPage:'Landing page',received:'Received at',optOut:'Opt out',fields:'Custom fields',
}

function Sources({data,send,origin,wid}:{data:IntakeData;send:Send;origin?:string|null;wid:string}) {
  const [mapping,setMapping]=useState<Record<string,string>>({})
  const [formId,setFormId]=useState('')
  const endpoint=(origin || '')+'/api/crm/intake'
  const incoming=(key:string)=>mapping[key]?.trim() || key
  const names=mappingKeys.map(incoming)
  const duplicate=names.find((name,i)=>names.indexOf(name)!==i)
  const sample=JSON.stringify({
    [incoming('ref')]:'web-1001',[incoming('name')]:'Sample contact',[incoming('phone')]:'+12025550123',
    [incoming('interest')]:'Test drive',...(formId.trim() && {[incoming('form')]:formId.trim()}),
  },null,2)
  function fields(keys:string[]) {
    return <div className={s.mapping}>{keys.map(key=>
      <label key={key}><span>{fieldLabels[key]}</span>
        <input placeholder={key} value={mapping[key] ?? ''} autoComplete="off" maxLength={80}
          aria-invalid={duplicate===incoming(key)} onChange={e=>setMapping({...mapping,[key]:e.target.value})}/>
      </label>)}</div>
  }
  return <>
    <section className={s.editor}>
      <div className={s.connection}>
        <form className={s.stack} onSubmit={event=>{
          event.preventDefault()
          if (duplicate) return
          const form=new FormData(event.currentTarget)
          const overrides=Object.fromEntries(mappingKeys.filter(key=>incoming(key)!==key).map(key=>[key,incoming(key)]))
          send({kind:'source',source:form.get('source'),account:form.get('account'),form:formId.trim(),mapping:overrides},'Sender registered.')
        }}>
          <div><h2>Register sender</h2>
            <p>Give each website or integration its own token for this workspace.</p>
          </div>
          <div className={s.grid}>
            <label>Source<input name="source" list="sources" required maxLength={80} defaultValue="Website"/></label>
            <datalist id="sources">{['Website','Custom webhook','Google Ads','TikTok','Meta'].map(v=><option key={v}>{v}</option>)}</datalist>
            <label>Account<input name="account" required maxLength={80} placeholder="Main website"/></label>
          </div>
          <label>Restrict to form<input maxLength={150} placeholder="All forms" value={formId} onChange={e=>setFormId(e.target.value)}/></label>
          <details className={s.disclosure}>
            <CrmSummary>Map incoming fields</CrmSummary>
            <div className={s.stack}>
              <p>Keep the defaults or enter the JSON key your server sends for each field.</p>
              {fields(mappingKeys.slice(0,3))}
              <details className={s.disclosure}>
                <CrmSummary>Optional fields</CrmSummary>
                {fields(mappingKeys.slice(3))}
              </details>
            </div>
          </details>
          {duplicate && <strong role="alert">Use a different key for each field. “{duplicate}” appears twice.</strong>}
          <div className={s.row}>
            <Button type="submit" disabled={!!duplicate}>Generate sender token</Button>
            <small>Shown only once</small>
          </div>
        </form>
        <aside className={s.stack}>
          <div><h2>Website webhook</h2>
            <p>Send submissions from a trusted server. Keep the token out of browser code.</p>
          </div>
          <div className={s.endpoint}>
            <span className="badge">POST</span><code>{endpoint}</code>
            <Copy label="endpoint" value={endpoint}/>
          </div>
          <div>
            <strong>Request headers</strong>
            <code className={s.snippet}>Authorization: Bearer &lt;sender-token&gt;{'\n'}Content-Type: application/json</code>
          </div>
          {!duplicate && <div>
            <div className={s.row}><strong>Example body</strong><Copy key={sample} label="JSON" value={sample}/></div>
            <code className={s.snippet}>{sample}</code>
            <p>Use a unique submission ID. Reuse it when retrying the same request.</p>
          </div>}
          <Link className="quiet-link" href={'/w/'+wid+'/crm/social'}>Set up Facebook Lead Ads and social sources</Link>
        </aside>
      </div>
    </section>
    {data.sources.length>0 && <section className={s.editor+' '+s.stack}>
      <h2>Registered senders</h2>
      {data.sources.map(source=><div className={s.footer} key={source.id}>
        <div><strong>{source.source} · {source.account}</strong><p>{source.form||'All forms'} · {source.enabled?'Enabled':'Disabled'}</p></div>
        <Button variant="outline" onClick={()=>send({kind:'toggle',id:source.id,enabled:!source.enabled},'Sender updated.')}>
          {source.enabled?'Disable':'Enable'}</Button>
      </div>)}
    </section>}
  </>
}

export function Capture({wid,page,data,origin}:{wid:string;origin?:string|null;page:'crmMatching'|'crmSources'|'crmDuplicates';data:IntakeData}) {
  const [pending,start]=useTransition()
  const [message,setMessage]=useActionError()
  const [secret,setSecret]=useState('')
  const send:Send=(command,notice)=>{
    setSecret('')
    setMessage('')
    start(async()=>{
      try {
        const response=await intakeAction(wid,command)
        if (response.error) setMessage(response.error)
        else saved(notice)
        setSecret(response.result?.secret ?? '')
      } catch {setMessage('Save could not be confirmed. Refresh before trying again.')}
    })
  }
  return <fieldset disabled={pending} className={s.stack}>
    {(message||pending) && <p role="status">{pending?'Saving…':message}</p>}
    {secret && <aside className="panel grid min-w-0 gap-2 p-4"><h2>Copy your token now</h2>
      <code className="break-all select-all">{secret}</code><p>Only shown once. Store it on the sending server.</p>
      <div className={s.row}><Copy label="token" value={secret}/>
        <Button variant="outline" onClick={()=>setSecret('')}>Hide token</Button></div></aside>}
    {page==='crmSources' && <Sources {...{data,send,wid,origin}}/>}
    {page==='crmDuplicates' && (!data.disputes.length?<p className="panel p-5">No matches waiting for review.</p>:
      data.disputes.map(entry=><Match key={entry.id} {...{entry,wid,send,data}}/>))}
    {page==='crmMatching' && <form className={s.editor} onSubmit={event=>{
      event.preventDefault()
      const form=new FormData(event.currentTarget)
      send({kind:'policy',mode:form.get('mode'),days:Number(form.get('days')),names:form.has('names')},'Duplicate rules saved.')
    }}>
      <div className={s.stack}>
        <h2>Repeat inquiries</h2>
        <p>Exact source retries count once. A shared phone number always needs identity review. These preferences control which existing inquiries you can link.</p>
        <div className={s.grid}>
          <label>Allow linking to<select name="mode" defaultValue={data.policy.mode}>
            <option value="interest">Same sales interest</option><option value="active">Any active inquiry</option>
            <option value="separate">Always create a separate inquiry</option>
          </select></label>
          <label>Matching period in days<input type="number" name="days" min={1} max={3650} required defaultValue={data.policy.days}/></label>
        </div>
        <label className={s.check}><input type="checkbox" name="names" defaultChecked={data.policy.names}/>Also review exact name matches</label>
        <div><Button type="submit">Save duplicate rules</Button></div>
      </div>
    </form>}
  </fieldset>
}
