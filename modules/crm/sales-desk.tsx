'use client'

import { PipelineBoard } from './pipeline'
import { DeleteLead, RecoveryLink } from './recycle'
import { saved } from './feedback'
import { CrmSummary } from './disclosure'
import { useState } from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronRight, Plus } from 'lucide-react'
import { Pagination } from '@/components/pagination'
import { FilterBar } from './filter-bar'
import { filterQuery, stateLabels, type Filter, type View } from './filters'
import { StageShortcuts, ViewTabs, ViewTiles } from './lead-views'
import { DealsList } from './deals'
import { TargetProgress, type TargetData } from './targets'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent } from '@/components/ui/sheet'
import { downloadCsv, leadCsv } from './report-data'
import { changeQueue, exportInquiries } from './actions'
import { useJourney } from './use-journey'
import { schedule, type AgendaItem } from './agenda'
import { Calendar, Agenda } from './calendar'
import { SalesResults } from './sales-results'
import { deadlines, displayTime, missingByStage, type Desk, type Lead, type QueueEntry } from './journey'
import { NewLead, RecordPanel } from './record'
import { PageHeading } from '@/components/page-heading'
import { crmViews, type SalesPage } from './pages'
import type { Viewer } from './roles'
import { Worklist } from './worklist'
import s from './sales.module.css'

const InquiryTrend=dynamic(()=>import('./trend').then(m=>m.InquiryTrend))

type Props = {
  routing?:import('./routing-types').RoutingData; wid:string; user:string; page:Exclude<SalesPage,'crmReports'>; viewer:Viewer; desk:Desk; now:number; targets?:TargetData
  queue:QueueEntry[]; detail?:Lead|null
}

export function SalesDesk({wid,routing,user,viewer,desk,queue,detail,page,now,targets}:Props) {
  const router=useRouter()
  const {label,description,path:route}=crmViews[page]
  const path='/w/'+wid+'/'+route
  const can=(permission:string)=>viewer.permissions.includes(permission)
  const isToday=page==='crmToday' || page==='crmTeamToday'
  const agenda=page==='crmCalendar' || page==='crmFollowUps' || page==='crmMeetings'
  const {notice,setNotice,pending,start,save}=useJourney(wid)
  const {listing}=desk
  const {filter}=listing
  const go=(id?:string)=>router.replace(path+filterQuery(filter,listing.page,id),{scroll:false})
  const change=(next:Filter)=>start(()=>router.push(path+filterQuery({...filter,...next}),{scroll:false}))
  const [recordTab,setRecordTab]=useState<{id:string;tab?:string}>()
  const open=(id:string,tab?:string)=>{setNotice('');setRecordTab({id,tab});go(id)}
  const [creating,setCreating]=useState(false)
  function queueChange(lead:string,action:'claim'|'release') {
    setNotice('')
    start(async ()=>{
      try {
        const error=await changeQueue(wid,lead,action)
        if (error) setNotice(error)
        else saved(action==='claim'?'Assigned to you.':'Released to the queue.')
      } catch {setNotice('Could not confirm the assignment. Refresh before retrying.')}
    })
  }
  const {config}=desk
  const pipeline=config.pipelines.find(p=>p.id===filter.pipeline) ?? config.pipelines[0]
  const zone=desk.zone ?? 'Africa/Cairo'
  const time=(value:string|number)=>displayTime(value,zone)
  const day=new Intl.DateTimeFormat('sv-SE',{timeZone:zone})
  const today=day.format(now)
  const names=new Map(desk.staff.map(m=>[m.id,m.name]))
  const byId=new Map(desk.leads.map(l=>[l.id,l]))
  const leads=listing.order.flatMap(id=>byId.get(id) ?? [])
  const rows=leads.map(lead=>{
    const due=lead.closed || lead.contact?.optOut ? {attempt:null,contact:null} : deadlines(lead,config)
    const scheduled=lead.tasks?.filter(t=>t.state==='scheduled' && (t.kind==='meeting' || (!lead.closed && !lead.contact?.optOut))) ?? []
    const next=scheduled.reduce<typeof scheduled[number]|undefined>((first,item)=>
      !first || Date.parse(item.due)<Date.parse(first.due) ? item : first,undefined)
    const decision=lead.review==='pending'
    const feedback=lead.tasks?.some(t=>t.state==='held')
    const incomplete=lead.interest==='Interest pending' || missingByStage(lead,config).length>0
    const attendance=scheduled.some(t=>t.kind==='meeting' && Date.parse(t.ends ?? t.due)<=now)
    const deadline=due.attempt ?? due.contact
    const nextFirst=next && (!deadline || Date.parse(next.due)<=deadline)
    const dueAt=nextFirst ? Date.parse(next.due) : deadline
    const label=decision ? 'Qualification review' : feedback ? 'Feedback due' : attendance ? 'Confirm attendance' : nextFirst ? (next.kind==='meeting' ? 'Meeting' : 'Follow-up')
      : lead.closed ? stateLabels[lead.closed] : (lead.pending ? 'Needs approval' : lead.historical ? 'Historical' : lead.review==='returned' ? 'Review returned' : !lead.attempt ? 'First attempt' : !lead.connected ? 'Successful contact' :
        config.pipelines.find(p=>p.id===lead.pipeline)?.stages.find(st=>st.id===lead.stage)?.name)
    return {lead,due,incomplete,dueAt,label}
  })
  const reviews=routing?.reviews ?? []
  const assignments=new Map(desk.leads.filter(l=>l.owner_id===user && !l.closed && !l.historical)
    .map(l=>[l.id,Math.max(l.attempt?Date.parse(l.attempt):0,l.connected?Date.parse(l.connected):0)]))
  const alerts=routing?.alerts.filter(a=>byId.has(a.lead) &&
    (a.kind!=='assigned' || (assignments.get(a.lead) ?? Infinity)<Date.parse(a.at))) ?? []
  const approvals='/w/'+wid+'/crm/approvals'+filterQuery({team:filter.team})
  const openEvent=(id:string,review?:string)=>review ? router.push(approvals+'#'+review) : open(id)
  const events=isToday || agenda ? schedule(rows,now,zone,reviews) : []
  // These views list tasks; the others list leads.
  const tasks:Partial<Record<string,(item:AgendaItem)=>boolean>>={
    overdue:e=>e.late,
    followups:e=>e.label==='Follow-up' && e.day===today,
    meetings:e=>e.task?.kind==='meeting' && e.day===today,
    attendance:e=>e.label==='Confirm attendance',
    feedback:e=>e.label==='Feedback due',
  }
  const selected=isToday && filter.view ? tasks[filter.view] : undefined
  const appointments=events.filter(selected ?? (e=>e.task?.kind===(page==='crmMeetings' ? 'meeting' : 'followup')))
  const team=page==='crmTeamToday'
  const priorities:View[]=team ? ['overdue','unassigned','new','followups','meetings'] : ['overdue','new','followups','meetings']
  const views:View[]=isToday
    ? ['all',...(team ? ['transfers','reviews'] as const : []),'attempt','contact','no_next','missing','whatsapp','attendance','feedback']
    : ['all','untouched','untouched_me','no_next','overdue',...(viewer.scope==='assigned' ? [] : ['unassigned'] as const),'missing','whatsapp']
  const filtered=Object.keys(filter).some(key=>!['pipeline','month'].includes(key))
  const paged=page!=='crmPipeline' && page!=='crmCalendar'
  const noun=page==='crmCustomers' ? 'customers' : page==='crmDeals' ? 'deals' : 'leads'
  const customers=new Map<string,Lead[]>()
  if (page==='crmCustomers') for (const lead of leads) {
    if (lead.person) customers.set(lead.person,[...(customers.get(lead.person) ?? []),lead])
  }
  function download() {
    setNotice('')
    start(async()=>{
      const data=await exportInquiries(wid,leads.map(lead=>lead.id)).catch(()=>null)
      if (!data) return setNotice('The list or your access changed. Refresh before exporting.')
      downloadCsv('inquiries.csv',leadCsv(data))
      saved('Inquiry export prepared.')
    })
  }
  const status=<p className={s.status} role="status">{pending ? 'Saving…' : notice}</p>
  return <>
    <PageHeading title={label} description={description} action={can('create') && can('contacts') &&
      <Button onClick={()=>{setNotice('');setCreating(true)}}><Plus/>New lead</Button>}/>
    <section className={s.desk}>
      {!creating && !detail && status}
      {isToday && (reviews.length>0 || alerts.length>0) && <aside className="panel flex flex-wrap items-center gap-3 p-3 text-sm">
        {reviews.length>0 && <Link className="font-semibold underline underline-offset-4" href={approvals}>
          Needs approval ({reviews.length})</Link>}
        {reviews.length>0 && <small>Oldest request · {Math.max(0,Math.floor((now-Date.parse(reviews[0].created))/60000))} min waiting</small>}
        {alerts.some(a=>a.kind==='escalated') && <span className="badge">Backup review due</span>}
        {alerts.filter(a=>a.kind==='assigned').slice(0,3).map(a=>
          <button key={a.lead} className="underline underline-offset-4" onClick={()=>open(a.lead)}>
            Assigned · {desk.leads.find(l=>l.id===a.lead)?.interest ?? time(a.at)}
          </button>)}
      </aside>}
      <FilterBar {...{wid,page,path,desk}} contacts={can('contacts')} wide={viewer.scope!=='assigned' && !isToday}>
        {page==='crmPipeline' && config.pipelines.length>1 && <select aria-label="Pipeline" value={pipeline.id} disabled={pending}
          onChange={e=>change({pipeline:e.target.value,stage:undefined})}>
          {config.pipelines.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
        </select>}
        {(page==='crmLeads' || page==='crmCustomers') && can('export') &&
          <Button variant="outline" onClick={download} disabled={!leads.length || pending}>
            Export {leads.length} {leads.length===1?'inquiry':'inquiries'}
          </Button>}
        {page==='crmLeads' && (viewer.administrator || can('delete')) && <RecoveryLink wid={wid}/>}
        {page!=='crmPipeline' && <small>Times in {zone}</small>}
      </FilterBar>
      {isToday && <ViewTiles {...{path,listing}} views={priorities}/>}
      {page==='crmLeads' && <StageShortcuts {...{path,listing,config}}/>}
      {(isToday || page==='crmLeads') && <ViewTabs {...{path,listing,views}}/>}
      {isToday && queue.length>0 && <section><h2>Shared queue</h2>
        {queue.map(q=><div key={q.id} className={s.task}>{q.source} · {q.interest} · {Math.max(0,Math.floor((now-Date.parse(q.received_at))/60000))} min waiting
          <Button disabled={pending} onClick={()=>queueChange(q.id,'claim')}>Claim lead</Button></div>)}</section>}
      {page==='crmCalendar' && listing.total>leads.length && <p className="panel p-3 text-sm" role="status">
        Showing the first {leads.length} of {listing.total.toLocaleString('en-GB')} leads this month. Add a filter to narrow the calendar.</p>}
      <div className={isToday ? s.split : undefined}><div className="grid min-w-0 content-start gap-4">
      {page==='crmCalendar' ? <Calendar key={filter.month} items={events} month={filter.month!} {...{today,zone}} go={month=>change({month})} open={openEvent}/> :
        agenda || selected ? <div className={s.list}><Agenda items={appointments} zone={zone} open={openEvent}/></div> :
        page==='crmPipeline' ? <PipelineBoard key={pipeline.id} {...{rows,listing,config,pipeline,user,names,save,open,pending,now,zone}}
          permissions={viewer.permissions} leadsPath={'/w/'+wid+'/'+crmViews.crmLeads.path}/> :
        page==='crmDeals' ? <DealsList {...{desk,path,leads,zone,open}}
          owner={lead=>lead.owner_id===user ? 'You' : lead.owner_id ? names.get(lead.owner_id) ?? 'Assigned' : 'Unassigned'}/> : <div className={s.list}>
        {page==='crmCustomers' ? [...customers].map(([person,inquiries])=>
          <article className={s.customer} key={person}><div>
            <button onClick={()=>open(inquiries[0].id)}><strong>{inquiries[0].contact?.name}</strong></button>
            <small>{inquiries[0].contact?.phone}</small>
          </div><div className={s.actions}>{inquiries.map(l=>
            <Button key={l.id} variant="outline" onClick={()=>open(l.id)}>{l.interest} · {stateLabels[l.closed ?? 'open']}</Button>)}</div></article>)
          : rows.map(({lead,due,dueAt,label,incomplete})=><div key={lead.id} className={s.leadRow}>
          <button className={s.row} onClick={()=>open(lead.id)}>
            <strong className={s.time} data-late={!!dueAt && dueAt<now}>{dueAt ? time(dueAt) : '—'}</strong>
            <span><bdi>{lead.contact?.name ?? lead.source}</bdi><small>{lead.interest} · {lead.source}</small></span>
            <span>{label}{lead.whatsapp_pending_at && !lead.closed && <small>WhatsApp outcome missing</small>}{lead.pending && label!=='Needs approval' && <small>Needs approval</small>}{lead.closed && label!==lead.closed && <span className="badge ms-2">{lead.closed}</span>}<small>{incomplete ? 'Missing information' : lead.team}</small></span>
            <span>{lead.owner_id===user ? 'You' : (lead.owner_id && names.get(lead.owner_id)) ?? (lead.owner_id ? 'Assigned' : 'Unassigned')}
              {!lead.closed && <small>{due.attempt && 'Attempt by '+time(due.attempt)+' '}{due.contact && 'Contact by '+time(due.contact)}</small>}</span>
            <ChevronRight size={16}/>
          </button>
          {page==='crmLeads' && (viewer.administrator || (can('delete') && (lead.owner_id===user || can('edit_team')))) &&
            <DeleteLead wid={wid} id={lead.id} name={lead.contact?.name || lead.source} interest={lead.interest}/>}
          {viewer.mode==='queue' && !lead.owner_id && !lead.pending && !lead.released && can('assign') &&
            <Button disabled={pending} onClick={()=>queueChange(lead.id,'release')}>Release to queue</Button>}
        </div>)}
        {page==='crmCustomers' && !customers.size ? <div className={s.empty}><h2>No matching customers</h2>
            <p>Converted customers and their inquiries will appear here.</p></div> : !rows.length && <div className={s.empty}><h2>{filtered ? 'No matching records' : 'No leads yet'}</h2>
          <p>{filtered ? 'Try another view or search.' : can('create') ? 'Create a lead to start tracking calls, follow-ups and outcomes.' : 'Your assigned leads will appear here.'}</p></div>}
      </div>}
      {paged && <Pagination label="Lead pages" page={listing.page+1} total={listing.total} size={listing.size}
        noun={noun} href={n=>path+filterQuery(filter,n-1)}/>}
      </div>
      {isToday && <div className="grid min-w-0 content-start gap-4 empty:hidden">
        {targets && <TargetProgress wid={wid} data={targets} team={team}/>}
        {(filtered || listing.views.all>0) && <InquiryTrend leads={leads} zone={zone}
          now={Date.parse(listing.asOf)} activity={listing.activity}/>}
      </div>}
      </div>
      {page==='crmTeamToday' && !!desk.leads.length && can('reports') && <SalesResults totals={desk.totals} pipelines={config.pipelines}/>}
      {isToday && !filtered && !listing.views.all && !viewer.administrator && viewer.builtin && <details>
        <CrmSummary>View sample worklist</CrmSummary><Worklist team={page==='crmTeamToday'}/></details>}
      <Sheet open={creating || !!detail} onOpenChange={open=>{if(!open){setNotice('');if (creating) setCreating(false);else go()}}}>
        <SheetContent className={s.sheet}>
          {status}
          <fieldset disabled={pending} className={s.content} key={detail?.id}>
            {creating ? <NewLead configured={routing?.configured} {...{desk,user,viewer,save}} initialPerson={detail?.person} done={id=>{setCreating(false);go(id)}}/> :
              detail && <RecordPanel initialTab={recordTab?.id===detail.id ? recordTab.tab : undefined} wid={wid} routing={routing} {...{desk,user,viewer,save}} lead={detail} add={()=>setCreating(true)}/>}
          </fieldset>
        </SheetContent>
      </Sheet>
    </section>
  </>
}
