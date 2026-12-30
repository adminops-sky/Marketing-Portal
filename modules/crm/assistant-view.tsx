'use client'

import { saved } from './feedback'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Button, buttonVariants } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { features, featureKeys, needsLead, filterKeys, options, type Feature, type Filters, type Policy, type Settings } from './assistant'
import { requestReview, savePolicy, decideReview, searchResults, type Review } from './assistant-actions'
import { useJourney } from './use-journey'
import type { Viewer } from './roles'
import s from './config-editor.module.css'

type Base={wid:string;state:Settings}
const modes={off:'Off',local:'Rules only',openai:'AI provider'}
const dataControls={criteria:'Check qualification criteria',activity:'Include recent activity types and dates',reports:'Use sales report totals'}
const heading='font-heading text-lg font-semibold'
const link='underline underline-offset-4 text-sm'

/** `provider` is the name of the one saved in Integrations, `setup` the address of that setup for people who may change it. */
export function AiSettings({wid,state,provider,setup,canUse}:Base & {provider?:string;setup?:string;canUse:boolean}) {
  const [draft,set]=useState(state.policy)
  const {notice,setNotice,pending,start}=useJourney(wid)
  const update=(patch:Partial<Policy>)=>set({...draft,...patch})
  return <form className={s.editor+' '+s.stack} onSubmit={e=>{
    e.preventDefault()
    setNotice('')
    start(async()=>{
      try {
        const error=await savePolicy(wid,state.revision,draft)
        if (error) setNotice(error)
        else saved('Saved.')
      }
      catch {setNotice('Refresh to check whether the changes were saved.')}
    })
  }}>
    <fieldset disabled={pending} className={s.stack}>
      <div className={s.row}>
        <div>
          <h2 className={heading}>AI provider</h2>
          <p>{provider ? provider+' is set up for this workspace. Signals, marketing advice and this assistant share it.'
            : setup ? 'No provider is set up. Save one API key in Integrations, and signals, marketing advice and this assistant can use it.'
              : 'No provider is set up. Ask a workspace admin to save an API key in Integrations.'}</p>
        </div>
        {setup && <Link className={buttonVariants({variant:provider ? 'outline' : 'default'})} href={setup}>{provider ? 'Change provider' : 'Set up AI'}</Link>}
      </div>
      <div className={s.row+' '+s.block+' pt-4'}>
        <h2 className={heading}>Assistant mode</h2>
        {canUse && <Link className={link} href={'/w/'+wid+'/crm/assistant'}>Open assistant</Link>}
      </div>
      <div className={s.grid}>
        <FormSelect label="Processing" value={draft.mode} onValueChange={mode=>update({mode:mode as Policy['mode']})}
          options={Object.entries(modes).map(([value,label])=>({value,label,disabled:value==='openai' && !provider && state.policy.mode!=='openai'}))}/>
        <label>Monthly requests<Input type="number" required min={1} max={100000} value={draft.limit||''}
          onChange={e=>update({limit:Number(e.target.value)})}/></label>
      </div>
      <p>Rules only keeps analysis in the portal. The AI provider selects from approved suggestions using anonymous counts and status flags. Search and matching always run in the portal.</p>
      {draft.mode==='openai' && <>
        {!provider && <p role="alert" className="action-error">The assistant cannot use AI until a provider is set up. Choose Rules only to keep working without it.</p>}
        <div className={s.grid}>
          <label>Monthly budget · US cents<Input type="number" min={1} max={9999999} required value={draft.budget||''} onChange={e=>update({budget:Number(e.target.value)})}/></label>
          <label>Reserve per request · US cents<Input type="number" min={1} max={draft.budget} required value={draft.reserve||''} onChange={e=>update({reserve:Number(e.target.value)})}/></label>
        </div>
        <p>Use an upper bound for the configured model. Every request to the AI provider uses the reserve, even on failure or when one rule determines the answer. Provider invoices can differ.</p>
      </>}
      <div className={s.block+' pt-4'}>
        <h2 className={heading}>Tools</h2>
        <p>Grant “Use AI assistant” in CRM roles. Each tool also checks the user’s existing record and report permissions.</p>
        <div className={s.grid}>{featureKeys.map(f=><label className={s.check} key={f}>
          <input type="checkbox" checked={draft.features.includes(f)} onChange={e=>update({features:e.target.checked?[...draft.features,f]:draft.features.filter(v=>v!==f)})}/>{features[f]}
        </label>)}</div>
      </div>
      <div className={s.block+' pt-4'}>
        <h2 className={heading}>Allowed data</h2>
        {(Object.keys(dataControls) as (keyof typeof dataControls)[]).map(k=><label key={k} className={s.check}>
          <input type="checkbox" checked={draft[k]} onChange={e=>update({[k]:e.target.checked})}/>{dataControls[k]}
        </label>)}
      </div>
      <div className={s.footer+' pt-4'}>
        <p>This month · {state.used} requests · {state.reserved}¢ reserved · Resets at UTC midnight on the first</p>
        <Button type="submit" disabled={draft.mode==='openai' && !provider}>Save AI settings</Button>
      </div>
    </fieldset>
    {notice && <p role="status">{notice}</p>}
  </form>
}

type Inquiry={id:string;label:string;editable:boolean;draft:boolean;qualify:boolean}
export function Assistant({wid,state,viewer,leads,lead,term='',total}:Base & {viewer:Viewer;leads:Inquiry[];lead?:string;term?:string;total:number}) {
  const {policy}=state
  const can=(p:string)=>viewer.permissions.includes(p)
  const tools=featureKeys.filter(f=>policy.features.includes(f) && (
    f==='manager'||f==='campaign'?can('reports') && policy.reports && (f==='campaign' || viewer.scope!=='none'):
    f==='search'?viewer.scope!=='none':
    viewer.scope!=='none' && can('contacts') && (f!=='draft'||can('whatsapp')) && (f!=='qualification'||policy.criteria)))
  const [feature,choose]=useState<Feature>(lead && tools.includes('qualification')?'qualification':tools[0])
  const [ar,language]=useState(false)
  const [id,select]=useState(lead??'')
  const [query,ask]=useState('')
  const [review,show]=useState<Review>()
  const [draft,edit]=useState('')
  const [filters,filter]=useState<Filters>({})
  const [results,list]=useState<Awaited<ReturnType<typeof searchResults>>>()
  const {notice,setNotice,pending,start,save}=useJourney(wid)
  const base='/w/'+wid+'/crm/'
  const router=useRouter()
  const record=(id:string)=>base+'leads?lead='+id
  const available=leads.filter(l=>feature==='draft'?l.draft:feature==='qualification'?l.qualify:true)
  const selected=available.find(l=>l.id===id)
  function clear(){show(undefined);setNotice('');list(undefined);filter({})}
  function work(fn:()=>Promise<void>) {
    setNotice('')
    start(async()=>{try {await fn()} catch {setNotice('Unable to confirm this request. Refresh and try again.')}})
  }
  function decide(kind:'accept'|'dismiss'|'edited') {
    if (!review) return
    work(async()=>{
      const error=await decideReview(wid,review.run,review.feature,review.lead,kind)
      if (error) {clear();setNotice(error);return}
      if (review.filters && kind!=='dismiss') {
        const rows=await searchResults(wid,filters)
        show(undefined);list(rows)
        if (!rows) setNotice('Check your filters and access.')
      } else {
        show(undefined)
        saved(kind==='dismiss'?'Suggestion dismissed.':'Review recorded.')
      }
    })
  }
  return <section className={s.editor+' '+s.stack}>
    <div className={s.row}>
      <h2 className={heading}>{modes[policy.mode]} · {state.used} of {policy.limit} requests this month</h2>
      {can('ai_budget') && <Link href={base+'ai-settings'} className={link}>AI settings</Link>}
    </div>
    {policy.mode==='off' || !tools.length ? <p>{policy.mode==='off'?'The assistant is off for this workspace.':'No tools are enabled for this role.'} You can continue working in the CRM.</p> :
    <fieldset disabled={pending} className={s.stack}>
      <div className={s.grid}>
        <FormSelect label="Assistant tool" value={feature} onValueChange={next=>{clear();choose(next as Feature)}} options={tools.map(value=>({value,label:features[value]}))}/>
        {feature!=='search' && <FormSelect label="Response language" value={ar?'ar':'en'} onValueChange={next=>{clear();language(next==='ar')}}
          options={[{value:'en',label:'English'},{value:'ar',label:'العربية'}]}/>}
      </div>
      {needsLead(feature) && <>
        {(total>leads.length || term) && <label>Find an inquiry<Input type="search" defaultValue={term} maxLength={120} placeholder="Name, phone or interest"
          onKeyDown={e=>{
            if (e.key!=='Enter') return
            e.preventDefault()
            const value=e.currentTarget.value.trim()
            router.push(base+'assistant'+(value ? '?q='+encodeURIComponent(value) : ''))
          }}/><small>Press Enter. The list shows the latest {leads.length} matches.</small></label>}
        <FormSelect label="Inquiry" value={selected?.id??''} onValueChange={next=>{clear();select(next)}}
          options={[{value:'',label:'Choose an inquiry'},...available.map(l=>({value:l.id,label:l.label}))]}/>
        <p>Opted-out contacts are excluded. {feature==='draft'?'Only open inquiries assigned to you can have a reply draft.':feature==='qualification'?'Only open inquiries that are not qualified yet are listed.':''}</p>
      </>}
      {feature==='search' && <label>Search in English or Arabic
        <Input value={query} dir="auto" maxLength={160} onChange={e=>{clear();ask(e.target.value)}} placeholder="Open Facebook leads today"/>
        <small>Combine a status, source and date. Try “qualified leads last 7 days” or “عملاء الموقع اليوم”.</small>
      </label>}
      {!review && <div><Button disabled={needsLead(feature)?!selected:feature==='search'&&!query.trim()} onClick={()=>work(async()=>{
        clear()
        const result=await requestReview(wid,feature,id,query,ar)
        if (typeof result==='string') return setNotice(result)
        show(result);edit(result.text);filter(result.filters??{})
      })}>{pending?'Checking…':feature==='search'?'Preview filters':'Get suggestion'}</Button></div>}
      {review && <section className={s.stack+' '+s.block+' pt-4'} aria-live="polite">
        <div className={s.row}>
          <h3>{review.filters?'Review filters':features[feature]}</h3>
          <small>{review.external?'AI provider · approved suggestions only':'Workspace rules'} · Review within 15 minutes</small>
        </div>
        {review.filters?<div className={s.grid}>{filterKeys.map(k=><FormSelect key={k} label={k==='period'?'Received':k==='source'?'Source':'Status'} value={filters[k]??''}
          onValueChange={value=>{
            const next={...filters}
            if (value) next[k]=value
            else delete next[k]
            filter(next)
          }} options={[{value:'',label:'Any'},...options(k).map(value=>({value,label:value}))]}/>)}</div>:feature==='draft'?<>
          <label>Review and edit<Textarea rows={4} value={draft} dir="auto" onChange={e=>edit(e.target.value)}/></label>
          <div><Button variant="outline" disabled={!draft.trim()} onClick={async()=>{
            try {await navigator.clipboard.writeText(draft);saved('Copied. Nothing was sent.')}
            catch {setNotice('Select and copy the draft manually.')}
          }}>Copy draft</Button></div>
        </>:<strong dir={ar?'rtl':'ltr'}>{review.text}</strong>}
        {!!review.evidence.length && <div className="grid gap-2">
          <h4>Supporting records</h4>
          {review.evidence.map((value,i)=><p dir="auto" key={i}>{value}</p>)}
          <Link className={link} href={review.lead?record(review.lead):base+'reports?period=month&by='+(review.feature==='campaign' ? 'campaign' : 'owner')}>{review.lead?'Open inquiry':'View this month’s sales report'}</Link>
        </div>}
        {review.matches?.map(m=><Link key={m.id} href={record(m.id)} className={link}>{m.interest}</Link>)}
        <div className={s.footer+' pt-3'}>
          <Button variant="outline" onClick={()=>decide('dismiss')}>Dismiss</Button>
          {review.confirm && selected?.editable ?
            <Button onClick={()=>save({kind:'qualify',id,run:review.run},()=>show(undefined))}>Confirm qualification</Button> :
            <Button disabled={!!review.filters && !Object.keys(filters).length}
              onClick={()=>decide(draft!==review.text || (review.filters && JSON.stringify(filters)!==JSON.stringify(review.filters))?'edited':'accept')}>
              {review.filters?'Apply filters':'Mark reviewed'}</Button>}
        </div>
      </section>}
      {results && <div className="grid gap-2"><h3>{results.count} matching inquiries</h3>
        <p>{Object.values(filters).join(' · ')}{results.count>50?' · Showing first 50':''}</p>
        {results.rows.map(row=><Link key={row.id} className={link} href={record(row.id)}>{row.label}</Link>)}
      </div>}
    </fieldset>}
    {notice && <p role="status">{notice}</p>}
  </section>
}
