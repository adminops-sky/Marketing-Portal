'use client'

import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { Check, CopyCheck, RefreshCw, ScanSearch, UserCheck, type LucideIcon } from 'lucide-react'
import { BulkPick, BulkPickAll, BulkRows, countOf } from '@/components/bulk-actions'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { CrmSummary } from './disclosure'
import { filterQuery } from './filters'
import type { Dispute, IntakeData } from './intake-types'
import { displayTime, written, type Config } from './journey'
import { LeadBulkBar } from './lead-bulk'
import { PhoneNumber } from './phone-number'
import { Review, useRoutingAction } from './routing'
import type { RoutingStaff } from './routing-types'
import { sources, type Submission } from './social-types'
import { useSocialAction } from './use-social'
import s from './config-editor.module.css'

// The database writes this when a form names no interest.
const interest=(value?:string)=>value==='Interest pending' ? undefined : value

function Match({wid,entry,staff,config}:{wid:string;entry:Dispute;staff:RoutingStaff[];config:Config}) {
  const {submit,status,pending}=useRoutingAction(wid)
  const {candidates,input}=entry
  const answers=config.fields.filter(field=>String(input.fields?.[field.id] ?? '')!=='')
  const [selected,select]=useState(candidates[0]?.id ?? '')
  const [owner,setOwner]=useState('')
  const [team,setTeam]=useState('')
  const existing=candidates.find(c=>c.id===selected)
  const canJoin=existing && !existing.closed
  const agent=staff.find(m=>m.id===owner)
  const teams=agent?.teams.length ? agent.teams : ['General']
  const decide=(decision:'link'|'new'|'separate',message:string)=>submit({kind:'match',id:entry.id,decision,lead:selected,
    ...(decision==='link' && agent && !existing?.pending && {owner,team:team || teams[0]})},message)
  return <fieldset disabled={pending} className={s.stack}>
    <div className={s.grid} style={{alignItems:'start'}}>
      <div>
        <h3>New inquiry</h3>
        <strong>{input.name}</strong>
        <div><PhoneNumber wid={wid} kind="review" id={entry.id} contact={input} name={input.name || 'the new inquiry'}/></div>
        <p>{interest(input.interest) ?? 'No interest given'}</p>
        {entry.client && <p>For <bdi>{entry.client}</bdi></p>}
        <p>{entry.source}, {entry.account}{input.campaign && ', '+input.campaign}</p>
        {input.note && <p dir="auto">{input.note}</p>}
        {answers.map(field=><p key={field.id}>{field.label}: <bdi>{written(input.fields?.[field.id])}</bdi></p>)}
      </div>
      {existing && <div>
        <h3>{canJoin ? 'Open lead' : 'Closed lead'}</h3>
        {candidates.length>1 && <FormSelect label="Compare with" value={selected} onValueChange={select}
          options={candidates.map(c=>({value:c.id,label:c.name+', '+c.interest,detail:c.closed ? 'Closed' : c.owner ?? 'Unassigned'}))}/>}
        <Link className="font-semibold underline underline-offset-4" href={'/w/'+wid+'/crm/leads?lead='+selected}>{existing.name}</Link>
        <div><PhoneNumber wid={wid} id={existing.id} contact={existing} name={existing.name}/>{existing.same && <small> Same number</small>}</div>
        <p>{existing.interest}</p>
        <p>{existing.source}, {existing.owner ?? 'Unassigned'}, received {displayTime(existing.at)}</p>
      </div>}
    </div>
    {/* A lead that waits for a decision itself changes hands only there. */}
    {canJoin && !existing.pending && staff.length>0 && <div className={s.grid}>
      <FormSelect label="Owner after joining" className="max-w-md" value={owner} onValueChange={id=>{setOwner(id);setTeam('')}}
        options={[{value:'',label:'Keep '+(existing.owner ?? 'unassigned')},...staff.map(m=>({value:m.id,label:m.name}))]}/>
      {agent && teams.length>1 && <FormSelect label="Team" value={team || teams[0]} onValueChange={setTeam} options={teams.map(value=>({value,label:value}))}/>}
    </div>}
    <div className={s.footer}>
      {status}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={()=>decide('separate','New contact added.')}>{existing ? 'Different person' : 'Add as a new contact'}</Button>
        {existing && <Button type="button" variant={canJoin ? 'outline' : 'default'} onClick={()=>decide('new','New lead added to the contact.')}>New lead for this contact</Button>}
        {canJoin && <Button type="button" onClick={()=>decide('link','The inquiry joined the lead.'+(answers.length ? ' Its answers are in the history of the lead.' : ''))}>Join this lead</Button>}
      </div>
    </div>
  </fieldset>
}

function Inquiry({wid,event:{id,input,channel,account}}:{wid:string;event:Submission}) {
  const {notice,pending,submit}=useSocialAction(wid)
  return <form onSubmit={e=>{
    e.preventDefault()
    const form=new FormData(e.currentTarget)
    submit({kind:'accept',id,name:String(form.get('name')),phone:String(form.get('phone')),interest:String(form.get('interest'))})
  }}>
    <fieldset className={s.stack} disabled={pending}>
      <div>
        <p>{sources[channel]}, account {account}, reference <bdi>{input.ref}</bdi>{input.sender && ', sender '+input.sender}</p>
        {input.excerpt && <blockquote dir="auto">{input.excerpt}</blockquote>}
        {[input.form,input.campaign,input.ad].some(Boolean) && <p>{[input.form&&'Form '+input.form,input.campaign&&'Campaign '+input.campaign,input.ad&&'Ad '+input.ad].filter(Boolean).join(', ')}</p>}
        {input.note && <p dir="auto" className="whitespace-pre-line">{input.note}</p>}
        {input.sender && <p>Check the original platform for sales interest. Leave the phone blank until the customer shares a number.</p>}
        {input.hidden && <p>Received number <PhoneNumber wid={wid} kind="form" id={id} contact={input} name={input.name || 'this inquiry'}/></p>}
      </div>
      {!input.fetchFailed && <div className={s.grid} style={{alignItems:'start'}}>
        <label>Contact name<Input required={!input.sender} name="name" maxLength={150} defaultValue={input.name}/></label>
        <label>Phone<Input name="phone" type="tel" defaultValue={input.phone}
          placeholder={input.hidden ? 'Leave empty to keep the received number' : 'Leave empty if there is none'}/>
          <small>Numbers outside Egypt need the country code.</small></label>
        <label>Interest<Input name="interest" maxLength={200} defaultValue={input.interest}/></label>
      </div>}
      <div className={s.footer}>
        {notice ? <strong role="alert">{notice}</strong> : <p role="status">{pending ? 'Saving…' : ''}</p>}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" type="button" onClick={()=>submit({kind:'dismiss',id})}>Dismiss inquiry</Button>
          {input.fetchFailed ? <Button type="button" onClick={()=>submit({kind:'retry',id})}><RefreshCw/>Retry form</Button> :
            <Button type="submit"><Check/>Accept inquiry</Button>}
        </div>
      </div>
    </fieldset>
  </form>
}

/** What to do when Meta does not hand over a lead. Every other failure keeps the words of the database. */
const refused:Record<string,string|undefined>={
  token:'The Page token no longer works. Save the Page again with a new one under Social sources',
  access:'Meta does not let this token read the lead. Check leads_retrieval and Leads Access in Meta Business settings',
}
const kinds={assignments:['Assignments',UserCheck],repeats:['Repeat inquiries',CopyCheck],forms:['New inquiries',ScanSearch]} as const satisfies Record<string,[string,LucideIcon]>
type Kind=keyof typeof kinds
type Item={kind:Kind;id:string;lead?:string;at:string;late?:boolean;title:string;reason:string;body:ReactNode}

function waited(now:string,at:string) {
  const minutes=Math.max(1,Math.floor((Date.parse(now)-Date.parse(at))/60000))
  return minutes<60 ? minutes+' min' : minutes<2880 ? Math.floor(minutes/60)+' h' : Math.floor(minutes/1440)+' days'
}

/** Everything that waits for a decision, longest wait first. `lead` opens the request about that lead. */
export function NeedsReview({wid,data,config,events,path,by,lead,group}:{
  wid:string;data:IntakeData;config:Config;events?:Submission[];path:string;by?:string;lead?:string;group?:string
}) {
  const all:Item[]=[
    ...data.reviews.map(review=>({kind:'assignments' as const,id:review.id,lead:review.lead,at:review.created,late:Date.parse(review.due)<Date.parse(data.now),
      title:[review.name,review.interest].filter(Boolean).join(', '),reason:review.reason,body:<Review {...{wid,data,config,review}}/>})),
    // A repeat inquiry has no team yet, so a team's list holds its assignments only.
    ...(group ? [] : data.disputes).map(entry=>({kind:'repeats' as const,id:entry.id,at:entry.created_at,
      title:[entry.input.name,interest(entry.input.interest)].filter(Boolean).join(', '),reason:entry.reason,body:<Match {...{wid,entry,config}} staff={data.staff}/>})),
    ...(group ? [] : events ?? []).map(event=>({kind:'forms' as const,id:event.id,at:event.arrived,
      title:event.input.name || sources[event.channel],reason:refused[event.input.fetchFailed] ?? event.reason,body:<Inquiry {...{wid,event}}/>})),
  ].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at))
  const kind=by && Object.hasOwn(kinds,by) ? by as Kind : undefined
  const items=kind ? all.filter(item=>item.kind===kind) : all
  // Only assignments take the same decision together. One request holds at most 100.
  const rows=items.flatMap(({lead,id,title})=>lead ? [{id:lead,version:id,name:title}] : []).slice(0,100)
  const count=(of?:Kind)=>{
    const list=of ? all.filter(item=>item.kind===of) : all
    // The database sends the first 100 repeats and the first 100 forms.
    return list.length+(data.disputes.length===100 && of!=='assignments' && of!=='forms' || events?.length===100 && of!=='assignments' && of!=='repeats' ? '+' : '')
  }
  return <>
    <nav className="segmented interior" aria-label="Type">
      {([undefined,...Object.keys(kinds)] as (Kind|undefined)[]).filter(of=>of!=='forms' || events).map(of=>
        <Link key={of ?? 'all'} href={path+filterQuery({by:of,team:group})} aria-current={kind===of ? 'page' : undefined}>
          {of ? kinds[of][0] : 'All'} {count(of)}</Link>)}
    </nav>
    {group && <p>Only the team <bdi>{group}</bdi>. <Link className="quiet-link" href={path}>Show everything</Link></p>}
    {lead && !all.some(item=>item.lead===lead) && <p role="status" className="panel p-3 text-sm">Nothing is waiting for that lead. Someone may have decided already.</p>}
    {/* Around the empty page too, so a refusal shows when somebody else decided the last ones. */}
    <BulkRows noun="lead" rows={rows}>{items.length ? <>
      <div className="mb-2 empty:hidden"><BulkPickAll label={'Select '+countOf(rows.length,'assignment')}/></div>
      <section className={s.editor+' '+s.queue} aria-label="Waiting for a decision">{items.map(({id,at,late,title,reason,body,...item})=>{
      const [name,Icon]=kinds[item.kind]
      return <div key={id}>{item.lead && <BulkPick id={item.lead}/>}<details name="needs-review" open={!!lead && item.lead===lead}>
        <CrmSummary icon={<Icon/>} meta={<>{late && <span className="badge">Late</span>} <span className="sr-only">{name}, waiting </span>{waited(data.now,at)}</>}>
          <bdi>{title}</bdi><small>{reason}</small>
        </CrmSummary>
        <div>{body}</div>
      </details></div>
    })}</section>
    </> : <Empty><EmptyHeader>
      <EmptyTitle>Nothing needs a decision</EmptyTitle>
      <EmptyDescription>Repeat inquiries that are unclear, transfer requests and leads nobody called appear here.</EmptyDescription>
    </EmptyHeader></Empty>}
      <LeadBulkBar assign wid={wid} desk={{config,staff:[],leads:[]}} routing={data}/>
    </BulkRows>
  </>
}
