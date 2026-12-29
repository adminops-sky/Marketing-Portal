'use client'

import { useState } from 'react'
import { ArrowRight, CalendarPlus, Phone, Plus, Tag } from 'lucide-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { daysLate, dayText, portalWallTime } from '@/lib/portal-time'
import { closedTasks } from '@/modules/workspace/contracts'
import { RecordActions, RecordForm, RecordLink, useLeave } from '@/modules/workspace/record-sheet'
import { TaskStatus } from '@/modules/workspace/task-status'
import { deadlineLabels, nextAction } from './agenda'
import { CrmSummary } from './disclosure'
import { deadlines, displayTime, editable, movable, moveBlock, type Desk, type Lead, type Reminder, type Save } from './journey'
import { RiskBadge } from './risk-badge'
import { RatingPicker, TagMenu, TagNames } from './labels'
import { Meeting } from './meeting'
import { PhoneNumber } from './phone-number'
import { dealToWin, sells } from './deal-stages'
import { Deals, type DealForm } from './record-deals'
import { Details } from './record-details'
import { Qualification } from './record-qualification'
import { LeadFiles } from './record-files'
import { LeadHistory, LeadTimeline } from './record-history'
import { LogActivity, NextFollowUp, WhatsAppPending, type Kind } from './record-log'
import type { Viewer } from './roles'
import { DesignatedOwner } from './routing'
import type { RoutingData } from './routing-types'
import { StagePicker } from './stage-picker'
import { OpenWhatsApp, reachable } from './whatsapp'
import s from './sales.module.css'
import r from './record.module.css'

// A button on the lead's row opens the record on the form for that action.
const logs:Record<string,{kind:Kind;result?:string;plan?:boolean}>={
  Call:{kind:'call',result:'Connected'},'No answer':{kind:'call',result:'No answer'},Meeting:{kind:'meeting'},WhatsApp:{kind:'whatsapp'},Note:{kind:'note'},'Follow-up':{kind:'note',plan:true},
}
type Props={
  lead:Lead;desk:Desk;viewer:Viewer;user:string;wid:string;save:Save;routing?:RoutingData;storage:boolean
  /** A tab, or an action from the lead's row. */
  start?:string;pick:(lead:Lead,stage:string)=>void;add:()=>void
  /** The deal to open under Deals. */
  deal?:DealForm
}

export function RecordPanel({lead,desk,viewer,user,wid,routing,storage,start='',deal:first,pick,add,...props}:Props) {
  const can=(permission:string)=>viewer.permissions.includes(permission)
  const save:Save=(command,done)=>props.save({...command,seen:lead.version},done)
  const leave=useLeave()
  const zone=desk.zone ?? 'Africa/Cairo'
  const now=Date.parse(desk.listing.asOf)
  const name=lead.contact?.name ?? lead.interest
  const edit=editable(lead,user,viewer.permissions)
  const waiting=lead.pending && !lead.owner_id
  const active=edit && !lead.closed && !waiting
  const contact=active && !!lead.contact && !lead.contact.optOut && (viewer.administrator || lead.owner_id===user)
  const phone=lead.contact?.phone, hidden=lead.contact?.hidden
  const demo=lead.source.startsWith('Demo · ')
  const international=hidden?.startsWith('+') || reachable(phone)
  const whatsapp=contact && international && lead.owner_id===user && can('whatsapp')
  const kinds:Kind[]=[...(contact && (phone || hidden) ? ['call' as const] : []),...(whatsapp ? ['whatsapp' as const] : []),...(active && lead.contact ? ['meeting' as const] : []),'note']

  const action=start ? logs[start] : whatsapp && lead.whatsapp_pending_at ? logs.WhatsApp : undefined
  const [tab,setTab]=useState(action || !start ? 'Activity' : start==='Review' ? 'Details' : start)
  const [deal,setDeal]=useState(first)
  const [kind,setKind]=useState<Kind>(action && kinds.includes(action.kind) ? action.kind : kinds[0])
  const [result,setResult]=useState(action?.result)
  const [plan,setPlan]=useState(!!action?.plan)
  const [editing,setEditing]=useState(start==='Details')
  const choose=(next:Kind)=>{ setPlan(false);setKind(next) }
  const log=(next:Kind)=>{ choose(next);setTab('Activity') }

  const stages=desk.config.pipelines.find(p=>p.id===lead.pipeline)?.stages ?? []
  const next=nextAction(lead,lead.closed || lead.contact?.optOut ? {attempt:null,contact:null} : deadlines(lead,desk.config),now,stages.find(stage=>stage.id===lead.stage)?.name)
  const late=next.dueAt!=null && next.dueAt<now
  const tasks=lead.tasks ?? []
  const open=[...tasks.filter(task=>task.state==='scheduled' || (task.kind==='meeting' && task.state==='held')),...(lead.linked ?? []).filter(task=>!closedTasks.includes(task.status))]
  const owner=lead.owner_id===user ? 'You' : desk.staff.find(member=>member.id===lead.owner_id)?.name ?? (lead.owner_id ? 'Assigned' : 'Nobody yet')
  const tags=lead.tags ?? []
  const deals=sells(lead,desk.config)
  const tabs=[['Activity'],['Details'],...(deals ? [['Deals',lead.deals!.length]] : []),['Tasks',open.length],...(lead.files ? [['Files',lead.files.length]] : []),['History']] as [string,number?][]

  return <>
    <SheetHeader>
      <SheetTitle><bdi>{name}</bdi></SheetTitle>
      <SheetDescription><bdi>{lead.interest}</bdi> from <bdi>{lead.source}</bdi>{lead.number ? ', lead '+lead.number : ''}</SheetDescription>
    </SheetHeader>
    <div className={r.marks}>
      {!lead.legacy && movable(lead,user,viewer.permissions) ? <StagePicker {...{stages,name}} value={lead.stage} pick={stage=>{
        const block=moveBlock(lead,desk.config,stage)
        if (block) { setTab(block==='Review' ? 'Details' : block);if (block==='Details') setEditing(true) }
        if (block==='Deals') { const id=dealToWin(lead.deals ?? []);if (id) setDeal(open=>open ?? {id,stage:'won'}) }
        pick(lead,stage)
      }}/> : <strong><bdi>{stages.find(stage=>stage.id===lead.stage)?.name ?? lead.stage}</bdi></strong>}
      {(edit || lead.rating) && <RatingPicker value={lead.rating} name={name} pick={edit ? rating=>save({kind:'rating',id:lead.id,rating}) : undefined}/>}
      {edit ? <TagMenu className={r.tags} tags={desk.listing.tags ?? []} value={tags} create={can('edit_team')} title={'Tags for '+name} label={(tags.join(', ') || 'No tags')+'. Change the tags of '+name}
        save={change=>save({kind:'tags',id:lead.id,...change})}>{tags.length ? <TagNames tags={tags}/> : <><Tag size={13} aria-hidden/>Add tags</>}</TagMenu>
        : tags.length>0 && <span className={r.tags}><TagNames tags={tags}/></span>}
      {lead.risk && <RiskBadge risk={lead.risk} now={now}/>}
    </div>
    {!lead.closed && <button type="button" className={r.nextStep} data-late={late || undefined} data-none={next.dueAt==null || undefined} onClick={()=>setTab(next.dueAt==null ? (lead.review ? 'Details' : 'Activity') : Object.values(deadlineLabels).includes(next.label!) ? 'Activity' : 'Tasks')}>
      <span><small>Next step</small><strong>{next.dueAt!=null ? next.label : lead.pending || lead.review ? next.label : 'Nothing planned'}</strong></span>
      {next.dueAt!=null && <time dateTime={new Date(next.dueAt).toISOString()}>{displayTime(next.dueAt,zone)}{late && ', late'}</time>}
      <ArrowRight size={16} aria-hidden/>
    </button>}
    <dl className={r.people}>
      {(phone || hidden) && <div><dt>Mobile</dt><dd><PhoneNumber wid={wid} id={lead.id} contact={lead.contact!} name={name} call={contact && !phone && !demo}/></dd></div>}
      <div><dt>Owner</dt><dd><bdi>{owner}</bdi></dd></div>
      {lead.team && <div><dt>Team</dt><dd><bdi>{lead.team}</bdi></dd></div>}
    </dl>
    {contact && <div className={r.reach}>
      {contact && phone && !demo && <a className={buttonVariants({variant:'outline'})} data-slot="button" href={'tel:'+phone} onClick={()=>log('call')}><Phone aria-hidden/>Call</a>}
      {whatsapp && !demo && <OpenWhatsApp wid={wid} lead={lead} show={()=>log('whatsapp')}/>}
      {kinds.includes('meeting') && <Button variant="outline" onClick={()=>log('meeting')}><CalendarPlus aria-hidden/>Meeting</Button>}
    </div>}
    {demo && <p className={r.hint}>This is a training record, so calls and messages are switched off.</p>}
    {lead.contact?.optOut ? <p className={r.hint}><strong>Do not contact.</strong> This person asked for no calls or messages.</p>
      : lead.contact && !international && !lead.closed && <p className={r.hint}>{!edit ? 'Ask the owner to add an international number.' : phone || hidden ? 'Add the country code under Details to use WhatsApp.' : 'Add a phone number under Details to call or use WhatsApp.'}</p>}
    {lead.pending && <p className={r.hint}>{waiting ? 'A manager still has to assign this inquiry.' : 'A transfer was requested. The current owner keeps the next appointment.'}
      {routing?.reviews.some(review=>review.lead===lead.id) && <RecordLink href={'/w/'+wid+'/crm/needs-review?lead='+lead.id} className="ms-2 underline underline-offset-4">Review assignment</RecordLink>}</p>}

    <Tabs value={tab} onValueChange={value=>setTab(value as string)}>
      <TabsList aria-label={'Record of '+name}>{tabs.map(([id,count])=><TabsTrigger key={id} value={id}>{id}{!!count && <span className={r.count}>{count}</span>}</TabsTrigger>)}</TabsList>
      <TabsContent value="Activity" className={r.panel}>
        {whatsapp && lead.whatsapp_pending_at && <WhatsAppPending {...{lead,desk,save}} answer={()=>choose('whatsapp')}/>}
        {active ? <LogActivity {...{lead,desk,user,viewer,save,kind,kinds,result,plan}} setKind={choose} saved={()=>{ setResult(undefined);setPlan(false) }}/>
          : !waiting && <p className={r.quietText}>{lead.closed==='won' ? 'This lead is won.'+(deals ? ' Its other deals continue under Deals.' : '') : lead.closed==='handoff' ? 'This lead was handed off.'
            : lead.closed ? 'Closed as lost'+(lead.lost_reason ? ': '+lead.lost_reason : '')+'. Choose an open stage to work on it again.' : 'You can read this lead but not change it.'}</p>}
        <LeadTimeline {...{lead,desk,wid}} only="activity"/>
      </TabsContent>
      <TabsContent value="Details" className={r.panel}>
        <Details {...{lead,desk,viewer,user,wid,save}} canEdit={edit} edit={editing} setEdit={setEditing}
          action={lead.person && lead.contact && can('create') && <Button type="button" variant="ghost" onClick={()=>leave(add)}><Plus aria-hidden/>New inquiry from this person</Button>}>
          {routing && lead.person && lead.contact && can('assign') && can('contacts') &&
            <DesignatedOwner wid={wid} lead={lead.id} current={routing.designated[lead.person]} staff={routing.staff.filter(member=>member.agent)}/>}
        </Details>
        {!waiting && !lead.legacy && <Qualification {...{lead,desk,viewer,user,save,wid}}/>}
      </TabsContent>
      {deals && <TabsContent value="Deals" className={r.panel}><Deals {...{lead,desk,wid,save}} edit={edit} form={deal} setForm={setDeal}/></TabsContent>}
      <TabsContent value="Tasks" className={r.panel}><Tasks {...{lead,desk,save,edit,now,zone}}/>{lead.linked!==undefined && <LinkedTasks {...{lead,desk,wid,now}}/>}</TabsContent>
      {lead.files && <TabsContent value="Files" className={r.panel}><LeadFiles {...{wid,lead,zone,edit,storage}} leads={can('edit_team')}/></TabsContent>}
      <TabsContent value="History" className={r.panel}><LeadHistory {...{lead,desk,wid}}/></TabsContent>
    </Tabs>
  </>
}

function Tasks({lead,desk,save,edit,now,zone}:{lead:Lead;desk:Desk;save:Save;edit:boolean;now:number;zone:string}) {
  const tasks=lead.tasks ?? []
  const over=tasks.filter(task=>task.kind==='followup' && task.state!=='scheduled')
  const current=tasks.filter(task=>task.kind==='meeting' || task.state==='scheduled')
  return <section className={r.section}>
    <h3>Follow-ups and meetings</h3>
    {!current.length && <p className={r.quietText}>No open follow-ups or meetings. {edit && !lead.closed ? 'Plan the next one with the form under Activity.' : ''}</p>}
    {current.map(task=>task.kind==='meeting' ? <Meeting key={task.id} task={task} desk={desk} lead={lead} save={save} canEdit={edit && !!lead.contact && !!lead.owner_id}/>
      : <FollowUp key={task.id} {...{task,lead,save,edit,now,zone}}/>)}
    {over.length>0 && <details className={r.section}><CrmSummary>Earlier follow-ups ({over.length})</CrmSummary>
      <ul className={r.rows}>{over.toReversed().map(task=><li key={task.id}><p>{displayTime(task.due,zone)}, {task.state==='done' ? 'completed' : 'cancelled'}</p>{task.note && <small dir="auto">{task.note}</small>}</li>)}</ul></details>}
  </section>
}

function LinkedTasks({lead,desk,wid,now}:{lead:Lead;desk:Desk;wid:string;now:number}) {
  // A task is late from the next day in Cairo, whatever the time zone of the CRM.
  const path='/w/'+wid+'/operations/tasks', today=portalWallTime(now).day
  return <section className={r.section}>
    <h3>Tasks</h3>
    {!lead.linked ? <p role="alert">The tasks could not be loaded. Refresh the page to try again.</p>
      : !lead.linked.length ? <p className={r.quietText}>There are no tasks here that you can open.</p>
      : <ul className={r.rows}>{lead.linked.map(({id,title,status,due_on:due,due_time:time,person})=>{
        const late=due && !closedTasks.includes(status) && daysLate(due,today)
        return <li key={id} className="relative">
          <RecordLink prefetch={false} className="name-link after:absolute after:inset-0" href={path+'?task='+id}><bdi>{title}</bdi></RecordLink>
          <p><TaskStatus status={status} variant="label"/><bdi>{person}</bdi>
            {due && <time dateTime={due} data-late={!!late || undefined}>Due {dayText(due+(time ? 'T'+time+'Z' : ''),'UTC',{year:false,time:!!time})}{late && ', '+late}</time>}</p>
        </li>
      })}</ul>}
    {desk.addTask && <RecordLink prefetch={false} className={buttonVariants({variant:'outline'})} data-slot="button" href={path+'?create=1&lead='+lead.id}><Plus aria-hidden/>Add task</RecordLink>}
  </section>
}

function FollowUp({task,lead,save,edit,now,zone}:{task:Reminder;lead:Lead;save:Save;edit:boolean;now:number;zone:string}) {
  const [due,setDue]=useState('')
  const change=(state:string,data:object={},done?:()=>void)=>save({kind:'task',id:lead.id,task:task.id,state,...data},done)
  return <article className={s.task}>
    <strong>Follow-up on {displayTime(task.due,zone)}{Date.parse(task.due)<now && ', late'}</strong>
    {task.note && <p dir="auto">{task.note}</p>}
    {edit && <>
      <div className={s.actions}>
        <Button onClick={()=>change('done')}>Complete</Button>
        <Button variant="outline" onClick={()=>change('cancelled')}>Cancel follow-up</Button>
      </div>
      <details><CrmSummary>Move to another time</CrmSummary>
        <RecordForm label="Move follow-up" save={(data,done)=>change('scheduled',data,()=>{ done();setDue('') })}>
          <NextFollowUp {...{due,setDue,zone,now}} required label="New time"/><RecordActions submit="Move follow-up"/>
        </RecordForm></details>
    </>}
  </article>
}
