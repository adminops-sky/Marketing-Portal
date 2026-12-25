'use client'

import { DeleteLead, RecoveryLink } from './recycle'
import { saved } from './feedback'
import { CrmSummary } from './disclosure'
import { useState } from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronRight, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent } from '@/components/ui/sheet'
import { downloadCsv, leadCsv } from './report-data'
import { changeQueue, exportInquiries } from './actions'
import { useJourney } from './use-journey'
import { schedule, type AgendaItem } from './agenda'
import { Calendar, Agenda } from './calendar'
import { SalesResults } from './sales-results'
import { deadlines, displayTime, editable, missingByStage, type Desk, type Lead, type QueueEntry, type Save } from './journey'
import { NewLead, RecordPanel } from './record'
import { PageHeading } from '@/components/page-heading'
import { crmViews, type SalesPage } from './pages'
import type { Viewer } from './roles'
import { Worklist } from './worklist'
import s from './sales.module.css'

const InquiryTrend=dynamic(()=>import('./trend').then(m=>m.InquiryTrend))

type Props = {
  routing?:import('./routing-types').RoutingData; wid:string; user:string; page:Exclude<SalesPage,'crmReports'>; viewer:Viewer; desk:Desk; now:number
  queue:QueueEntry[]; detail?:Lead|null
}

function Board({desk,leads,user,viewer,save,open}:Pick<Props,'desk'|'user'|'viewer'> & {
  leads:Lead[];save:Save;open:(id:string)=>void
}) {
  const [pipeline,setPipeline]=useState(desk.config.pipelines[0].id)
  const current=desk.config.pipelines.find(p=>p.id===pipeline) ?? desk.config.pipelines[0]
  function move(id:string,stage:string) {
    const lead=leads.find(l=>l.id===id && l.pipeline===current.id)
    if (!lead || (lead.pending && !lead.owner_id) || !editable(lead,user,viewer.permissions) || lead.stage===stage || lead.qualified_at || lead.closed) return
    if (stage==='qualified' && (current.method ?? desk.config.method)==='ai') return open(id)
    save({id,kind:stage==='qualified' ? 'qualify' : 'move',stage})
  }
  return <>
    <label className={s.select}>Pipeline<select value={current.id} onChange={e=>setPipeline(e.target.value)}>
      {desk.config.pipelines.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
    </select></label>
    <div className={s.board}>
      {current.stages.map(stage=>{
        const items=leads.filter(l=>l.pipeline===current.id && l.stage===stage.id && !l.closed)
        return <section key={stage.id} style={{borderTopColor:stage.color}} onDragOver={e=>e.preventDefault()}
          onDrop={e=>{e.preventDefault();move(e.dataTransfer.getData('text/plain'),stage.id)}}>
          <h3>{stage.name} · {items.length}</h3>
          {items.map(l=>{
            const allowed=(!l.pending || !!l.owner_id) && editable(l,user,viewer.permissions) && !l.qualified_at && l.review!=='pending'
            return <article key={l.id} draggable={allowed} onDragStart={e=>e.dataTransfer.setData('text/plain',l.id)}>
              <button onClick={()=>open(l.id)}><strong>{l.contact?.name ?? l.source}</strong><br/>{l.interest}</button>
              {allowed && <form className={s.stage} onSubmit={e=>{
                e.preventDefault()
                move(l.id,String(new FormData(e.currentTarget).get('stage')))
              }}><label>Move to<select name="stage" defaultValue={stage.id}>
                {current.stages.map(st=><option key={st.id} value={st.id}>
                  {st.id==='qualified' && (current.method ?? desk.config.method)==='review' ? 'Request review' : st.name}
                </option>)}
              </select></label>
                <Button type="submit" variant="outline">Move</Button>
              </form>}
              {l.review==='pending' && <small>Review pending</small>}
            </article>
          })}
        </section>
      })}
    </div>
  </>
}

export function SalesDesk({wid,routing,user,viewer,desk,queue,detail,page,now}:Props) {
  const router=useRouter()
  const {label,description,path:route}=crmViews[page]
  const path='/w/'+wid+'/'+route
  const can=(permission:string)=>viewer.permissions.includes(permission)
  const isToday=page==='crmToday' || page==='crmTeamToday'
  const agenda=page==='crmCalendar' || page==='crmFollowUps' || page==='crmMeetings'
  const {notice,setNotice,pending,start,save}=useJourney(wid)
  const {listing}=desk
  function locationFor(pageNumber:number,id?:string) {
    const params=new URLSearchParams()
    if (listing?.term) params.set('q',listing.term)
    if (listing?.group) params.set('team',listing.group)
    if (pageNumber>0) params.set('p',String(pageNumber))
    if (id) params.set('lead',id)
    return path+(params.size?'?'+params:'')
  }
  const go=(id?:string)=>router.replace(locationFor(listing?.page??0,id),{scroll:false})
  const open=(id:string)=>{setNotice('');go(id)}
  const [filter,setFilter]=useState('All')
  const [term,setTerm]=useState('')
  const [localTeam,setTeam]=useState('')
  const team=listing?.group??localTeam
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
  const zone=desk.zone ?? 'Africa/Cairo'
  const time=(value:string|number)=>displayTime(value,zone)
  const day=new Intl.DateTimeFormat('sv-SE',{timeZone:zone})
  const today=day.format(now)
  const query=term.trim().toLowerCase()
  const names=new Map(desk.staff.map(m=>[m.id,m.name]))
  const teams=[...new Set(desk.leads.map(l=>l.team))]
  const leads=desk.leads.filter(l=>(page!=='crmToday' || l.owner_id===user) && (!team || l.team===team) &&
    (!query || [l.interest,l.contact?.name,l.contact?.phone,l.source,l.team,l.owner_id && names.get(l.owner_id),
      ...Object.values(l.fields ?? {}).map(String)].some(value=>value?.toLowerCase().includes(query))))
  const rows=leads.map(lead=>{
    const due=lead.closed || lead.contact?.optOut ? {attempt:null,contact:null} : deadlines(lead,config)
    const scheduled=lead.tasks?.filter(t=>t.state==='scheduled' && (t.kind==='meeting' || (!lead.closed && !lead.contact?.optOut))) ?? []
    const next=scheduled[0]
    const decision=lead.review==='pending'
    const feedback=lead.tasks?.some(t=>t.state==='held')
    const incomplete=lead.interest==='Interest pending' || missingByStage(lead,config).length>0
    const attendance=scheduled.some(t=>t.kind==='meeting' && Date.parse(t.ends ?? t.due)<=now)
    const deadline=due.attempt ?? due.contact
    const nextFirst=next && (!deadline || Date.parse(next.due)<=deadline)
    const dueAt=nextFirst ? Date.parse(next.due) : deadline
    const label=decision ? 'Qualification review' : feedback ? 'Feedback due' : attendance ? 'Confirm attendance' : nextFirst ? (next.kind==='meeting' ? 'Meeting' : 'Follow-up')
      : lead.closed ?? (lead.pending ? 'Needs approval' : lead.historical ? 'Historical' : lead.review==='returned' ? 'Review returned' : !lead.attempt ? 'First attempt' : !lead.connected ? 'Successful contact' :
        config.pipelines.find(p=>p.id===lead.pipeline)?.stages.find(st=>st.id===lead.stage)?.name)
    return {lead,due,decision,incomplete,dueAt,label}
  }).sort((a,b)=>Number(b.decision)-Number(a.decision) || (a.dueAt ?? Infinity)-(b.dueAt ?? Infinity))
  const teamLeads=new Set(desk.leads.filter(lead=>!team || lead.team===team).map(l=>l.id))
  const reviews=routing?.reviews.filter(r=>!team || teamLeads.has(r.lead)) ?? []
  const assignments=new Map(desk.leads.filter(l=>l.owner_id===user && !l.closed && !l.historical)
    .map(l=>[l.id,Math.max(l.attempt?Date.parse(l.attempt):0,l.connected?Date.parse(l.connected):0)]))
  const alerts=routing?.alerts.filter(a=>teamLeads.has(a.lead) &&
    (a.kind!=='assigned' || (assignments.get(a.lead) ?? Infinity)<Date.parse(a.at))) ?? []
  const approvals='/w/'+wid+'/crm/approvals'+(team?'?team='+encodeURIComponent(team):'')
  const openEvent=(id:string,review?:string)=>review ? router.push(approvals+'#'+review) : open(id)
  const events=isToday || agenda ? schedule(rows,now,zone,reviews) : []
  type Row=typeof rows[number]
  const filters:Record<string,(row:Row)=>boolean>={
    All:()=>true,
    ...(page==='crmTeamToday' ? {
      'Unassigned':(r:Row)=>!r.lead.owner_id && !r.lead.closed,
      'Transfers':(r:Row)=>!!r.lead.owner_id && r.lead.pending,
      'Qualification reviews':(r:Row)=>r.decision,
    } : {}),
    'New today':r=>day.format(Date.parse(r.lead.received_at))===today,
    'First attempt':r=>!!r.due.attempt,
    'Successful contact':r=>!!r.due.contact,
    'Missing info':r=>r.incomplete && !r.lead.closed,
    'WhatsApp pending':r=>!!r.lead.whatsapp_pending_at && !r.lead.closed,
  }
  const tasks:Record<string,(item:AgendaItem)=>boolean>={
    'Overdue':e=>e.late,
    'Follow-ups':e=>e.label==='Follow-up' && e.day===today,
    'Meetings':e=>e.task?.kind==='meeting' && e.day===today,
    'Attendance':e=>e.label==='Confirm attendance',
    'Feedback':e=>e.label==='Feedback due',
  }
  const selected=isToday ? tasks[filter] : undefined
  const visible=rows.filter(row=>isToday ? (filters[filter]?.(row) ?? true)
    : page==='crmCustomers' ? !!row.lead.customerSince && !!row.lead.person : true)
  const appointments=selected ? events.filter(selected) : events.filter(e=>
    e.task?.kind===(page==='crmMeetings' ? 'meeting' : 'followup'))
  const customers=new Map<string,Lead[]>()
  if (page==='crmCustomers') for (const {lead} of visible) {
    if (lead.person) customers.set(lead.person,[...(customers.get(lead.person) ?? []),lead])
  }
  function download() {
    setNotice('')
    start(async()=>{
      const data=await exportInquiries(wid,visible.map(row=>row.lead.id)).catch(()=>null)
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
      {isToday && <div className={s.actions}>
        {(['crmLeads','crmCustomers','crmCalendar','crmPipeline'] as const).map(key=>
          (key!=='crmCustomers' || can('contacts')) && <Link className="quiet-link" key={key} aria-label={'Open '+crmViews[key].label} href={'/w/'+wid+'/'+crmViews[key].path}>
            {crmViews[key].label}</Link>)}
      </div>}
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
      <div className={s.toolbar}>
        {listing ? <form key={listing.term+'/'+listing.group} className={s.actions} action={path} role="search">
          <input name="q" type="search" aria-label="Search visible leads" placeholder={can('contacts')?'Name, phone, interest or source':'Interest or source'} defaultValue={listing.term} maxLength={120}/>
          <select name="team" aria-label="Filter by group" defaultValue={listing.group}>
            <option value="">All groups</option>{listing.teams.map(t=><option key={t}>{t}</option>)}
          </select>
          <Button type="submit" variant="outline">Search</Button>
          {(listing.term || listing.group) && <Link className="underline" href={path}>Clear filters</Link>}
        </form> : <>
        <input type="search" aria-label="Search visible leads" placeholder="Search leads and contacts" value={term} onChange={e=>setTerm(e.target.value)}/>
        {teams.length>0 && <select aria-label="Filter by group" value={team} onChange={e=>setTeam(e.target.value)}>
          <option value="">All groups</option>{teams.map(t=><option key={t}>{t}</option>)}
        </select>}
        </>}
        {(page==='crmLeads' || page==='crmCustomers') && can('export') &&
          <Button variant="outline" onClick={download} disabled={!visible.length || pending}>
            Export {visible.length} {visible.length===1?'inquiry':'inquiries'}
          </Button>}
        {page==='crmLeads' && (viewer.administrator || can('delete')) && <RecoveryLink wid={wid}/>}
        <small>Times in {zone}</small>
      </div>
      {isToday && (listing || desk.leads.length>0) && <InquiryTrend leads={leads} zone={zone}
        now={listing?Date.parse(listing.asOf):now} activity={listing?.activity}/>}
      {isToday && queue.length>0 && <section><h2>Shared queue</h2>
        {queue.map(q=><div key={q.id} className={s.task}>{q.source} · {q.interest} · {Math.max(0,Math.floor((now-Date.parse(q.received_at))/60000))} min waiting
          <Button disabled={pending} onClick={()=>queueChange(q.id,'claim')}>Claim lead</Button></div>)}</section>}
      {listing && <nav className={s.actions} aria-label="Lead pages">
        <strong>{listing.total.toLocaleString('en-GB')} matching inquiries</strong>
        {listing.page>0 && <Link className="underline" href={locationFor(listing.page-1)}>Previous</Link>}
        <span>Page {listing.page+1} of {Math.max(1,Math.ceil(listing.total/50))}</span>
        {(listing.page+1)*50<listing.total && <Link className="underline" href={locationFor(listing.page+1)}>Next</Link>}
        {isToday && <small>Trends cover all matches. Workload filters below count this page only.</small>}
      </nav>}
      {isToday && <div className={s.filters}>{Object.entries(filters).map(([key,accept])=>
        <button key={key} aria-pressed={filter===key} onClick={()=>setFilter(key)}><strong>{rows.filter(accept).length}</strong>{key}</button>)}
        {Object.entries(tasks).map(([key,accept])=>
          <button key={key} aria-pressed={filter===key} onClick={()=>setFilter(key)}><strong>{events.filter(accept).length}</strong>{key}</button>)}
      </div>}
      {page==='crmCalendar' ? <Calendar items={events} {...{today,zone}} open={openEvent}/> :
        agenda || selected ? <div className={s.list}><Agenda items={appointments} zone={zone} open={openEvent}/></div> :
        page==='crmPipeline' ? <Board {...{desk,leads,user,viewer,save,open}}/> : <div className={s.list}>
        {page==='crmCustomers' ? [...customers].map(([person,inquiries])=>
          <article className={s.customer} key={person}><div>
            <button onClick={()=>open(inquiries[0].id)}><strong>{inquiries[0].contact?.name}</strong></button>
            <small>{inquiries[0].contact?.phone}</small>
          </div><div className={s.actions}>{inquiries.map(l=>
            <Button key={l.id} variant="outline" onClick={()=>open(l.id)}>{l.interest} · {l.closed ?? 'Open'}</Button>)}</div></article>)
          : visible.map(({lead,due,dueAt,label,incomplete})=><div key={lead.id} className={s.leadRow}>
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
            <p>Converted customers and their inquiries will appear here.</p></div> : !visible.length && <div className={s.empty}><h2>{listing || desk.leads.length ? 'No matching records' : 'No leads yet'}</h2>
          <p>{listing || desk.leads.length ? 'Try another view or search.' : can('create') ? 'Create a lead to start tracking calls, follow-ups and outcomes.' : 'Your assigned leads will appear here.'}</p></div>}
      </div>}
      {page==='crmTeamToday' && !!desk.leads.length && can('reports') && <SalesResults totals={desk.totals} pipelines={config.pipelines}/>}
      {isToday && !listing && !desk.leads.length && !viewer.administrator && viewer.builtin && <details>
        <CrmSummary>View sample worklist</CrmSummary><Worklist team={page==='crmTeamToday'}/></details>}
      <Sheet open={creating || !!detail} onOpenChange={open=>{if(!open){setNotice('');if (creating) setCreating(false);else go()}}}>
        <SheetContent className={s.sheet}>
          {status}
          <fieldset disabled={pending} className={s.content} key={detail?.id}>
            {creating ? <NewLead configured={routing?.configured} {...{desk,user,viewer,save}} initialPerson={detail?.person} done={id=>{setCreating(false);go(id)}}/> :
              detail && <RecordPanel wid={wid} routing={routing} {...{desk,user,viewer,save}} lead={detail} add={()=>setCreating(true)}/>}
          </fieldset>
        </SheetContent>
      </Sheet>
    </section>
  </>
}
