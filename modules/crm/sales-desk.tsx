'use client'

import { PipelineBoard } from './pipeline'
import { AssignSheet, LeadBulkBar } from './lead-bulk'
import { DetailsMenu, LeadRow, useLeadDetails, type LeadLink } from './lead-rows'
import { RecoveryLink, RecoveryRow, recoveryPick, restoreAction, type DeletedLead } from './recycle'
import { saved } from './feedback'
import { CrmSummary } from './disclosure'
import { useOptimistic, useState, useTransition, type ReactNode } from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Plus } from 'lucide-react'
import { BulkBar, BulkPickAll, BulkRows } from '@/components/bulk-actions'
import { ListRows, TablePanel } from '@/components/data-table'
import { Pagination } from '@/components/pagination'
import type { TableState } from '@/lib/table-state'
import { FilterBar } from './filter-bar'
import { display, filterQuery, shortNumber, sortLabels, type Filter, type FilterKey, type View } from './filters'
import { PhaseTabs, ViewTiles } from './lead-views'
import { DealsList } from './deals'
import { dealToWin } from './deal-stages'
import type { DealForm } from './record-deals'
import { CustomersList } from './customers'
import { TargetProgress, type TargetData } from './targets'
import { Button } from '@/components/ui/button'
import { SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { FormSelect } from '@/components/ui/filter-select'
import { RecordSheet } from '@/modules/workspace/record-sheet'
import { downloadCsv, leadCsv } from './report-data'
import { exportInquiries } from './actions'
import { useJourney } from './use-journey'
import { nextAction, schedule } from './agenda'
import { Calendar } from './calendar'
import { PeoplePanel } from './people-panel'
import { deadlines, displayTime, editable, leadChanged, missingByStage, movable, moveBlock, type Desk, type Lead } from './journey'
import { PageHeading } from '@/components/page-heading'
import { canRecycle, crmViews, type SalesPage } from './pages'
import type { Viewer } from './roles'
import { Worklist } from './worklist'
import s from './sales.module.css'

// The list loads without the record. Opening a lead asks for the record's code and data at the same time.
const loadRecord=()=>import('./record')
const RecordPanel=dynamic(()=>loadRecord().then(m=>m.RecordPanel))
const NewLead=dynamic(()=>import('./new-lead').then(m=>m.NewLead))

type Props = {
  routing?:import('./routing-types').RoutingData; storage:boolean; wid:string; user:string; page:Exclude<SalesPage,'crmReports'>; viewer:Viewer; desk:Desk; now:number; targets?:TargetData
  detail?:Lead|null
  /** Beside the list of Today: the person's own tasks, and this month for a role that sees reports. */
  aside?:ReactNode
  /** The address names a lead that was moved, deleted or is out of this person's reach. */
  gone?:boolean
  /** The leads page with the filter "Deleted": these rows take the place of the leads. */
  deleted?:DeletedLead[]
}

// These pages draw leads as rows of a list. The others have a table, a board or a month.
const rowsOf:readonly SalesPage[]=['crmToday','crmLeads']

function Split({on,children}:{on:boolean;children:ReactNode}) {
  return on ? <div className={s.today}>{children}</div> : children
}

/** What is known from the list, until the whole record arrives. */
function OpeningLead({lead}:{lead?:Lead}) {
  return <div aria-busy="true" className="grid gap-4">
    <SheetHeader><SheetTitle><bdi>{lead ? lead.contact?.name ?? lead.interest : 'Opening lead'}</bdi></SheetTitle></SheetHeader>
    <Skeleton className="h-9 w-44"/><Skeleton className="h-16"/><Skeleton className="h-10"/><Skeleton className="h-64"/>
  </div>
}

function DeletedLeads({wid,deleted,filter,listing,path}:{wid:string;deleted:DeletedLead[];filter:Filter;listing:Desk['listing'];path:string}) {
  return <TablePanel fill label="Lead list"><ListRows key={filterQuery(filter,listing.page)} label="Deleted leads" page={listing.page+1} size={listing.size}
    head={<><BulkPickAll/><small className={s.zone}>Times in UTC</small></>}
    foot={<><Pagination label="Lead pages" page={listing.page+1} total={listing.total} size={listing.size}
      href={n=>path+filterQuery(filter,n-1)} sizeHref={n=>path+filterQuery({...filter,size:String(n)})}/><BulkBar actions={[restoreAction(wid)]}/></>}>
    {deleted.map(row=><RecoveryRow key={row.id} {...{wid,row}}/>)}
    {!deleted.length && <div className={s.empty}><h2>{Object.keys(filter).some(key=>key!=='state' && !display.includes(key as FilterKey)) ? 'No matching deleted leads' : 'No deleted leads'}</h2>
      <p>{shortNumber(filter.q) || 'Deleted leads appear here, and you can restore them with their history.'}</p></div>}
  </ListRows></TablePanel>
}

export function SalesDesk({wid,routing,storage,user,viewer,desk,detail,page,now,targets,deleted,aside,gone}:Props) {
  const router=useRouter()
  const {label,description,path:route}=crmViews[page]
  const path='/w/'+wid+'/'+route
  const can=(permission:string)=>viewer.permissions.includes(permission)
  const isToday=page==='crmToday'
  // One Today for every role. Someone who sees a team gets the team, and can switch to their own leads.
  const team=viewer.scope!=='assigned'
  const {notice,setNotice,pending,busy,start,save}=useJourney(wid)
  const [reloading,reload]=useTransition()
  const {listing}=desk
  const {filter}=listing
  const board=page==='crmLeads' && filter.as==='board' && !deleted
  const dealBoard=page==='crmDeals' && filter.as==='board'
  // The record opens and closes at once. The page behind it follows.
  const [shown,show]=useOptimistic(detail?.id)
  const [,visit]=useTransition()
  const href=(id?:string)=>path+filterQuery(filter,listing.page,id)
  const go=(id?:string)=>visit(()=>{ show(id);router[id && !detail ? 'push' : 'replace'](href(id),{scroll:false}) })
  const change=(next:Filter)=>start(()=>router.push(path+filterQuery({...filter,...next}),{scroll:false}))
  const [recordTab,setRecordTab]=useState<{id:string;tab?:string;deal?:DealForm;pushed:boolean}>()
  const [closed,setClosed]=useState<string>()
  if (closed && closed!==detail?.id) setClosed(undefined)
  const open=(id:string,tab?:string,deal?:DealForm)=>{void loadRecord();setNotice('');setRecordTab({id,tab,deal,pushed:!detail || (recordTab?.id===detail.id && recordTab.pushed)});go(id)}
  const link:LeadLink=(id,tab)=>({href:href(id),prefetch:false,scroll:false,draggable:false,onNavigate:event=>{ event.preventDefault();open(id,tab) }})
  function close() {
    setNotice('')
    // Opening a lead here added a step to the browser's history, so closing takes that step back.
    if (recordTab?.pushed && detail && recordTab.id===detail.id) { setClosed(detail.id);router.back() }
    else go()
  }
  const [creating,setCreating]=useState(false)
  const details=useLeadDetails()
  const [assigning,setAssigning]=useState<Lead>()
  function pick(lead:Lead,stage:string) {
    const tab=moveBlock(lead,desk.config,stage)
    if (tab) {
      const deal=tab==='Deals' ? dealToWin(lead.deals ?? []) : undefined
      open(lead.id,tab,deal ? {id:deal,stage:'won'} : undefined)
      setNotice(tab==='Deals' ? deal ? 'Enter the amount, then mark the deal won.' : 'Choose the deal that is won.' : tab==='Details' ? 'Complete the required details, then move the lead.' : 'Review the qualification first.')
    } else save({kind:'move',id:lead.id,stage})
  }
  const {config}=desk
  const pipeline=config.pipelines.find(p=>p.id===filter.pipeline) ?? config.pipelines[0]
  const zone=desk.zone ?? 'Africa/Cairo'
  const times='Times in '+zone
  const time=(value:string|number)=>displayTime(value,zone)
  const day=new Intl.DateTimeFormat('sv-SE',{timeZone:zone})
  const today=day.format(now)
  const names=new Map(desk.staff.map(m=>[m.id,m.name]))
  const byId=new Map(desk.leads.map(l=>[l.id,l]))
  const leads=listing.order.flatMap(id=>byId.get(id) ?? [])
  const rows=leads.map(lead=>{
    const due=lead.closed || lead.contact?.optOut ? {attempt:null,contact:null} : deadlines(lead,config)
    const incomplete=lead.interest==='Interest pending' || missingByStage(lead,config).length>0
    const stage=config.pipelines.find(p=>p.id===lead.pipeline)?.stages.find(st=>st.id===lead.stage)?.name
    // A list of today's meetings shows the meeting, also when something else comes first.
    const kind=filter.view==='meetings' ? 'meeting' : filter.view==='followups' ? 'followup' : undefined
    const task=isToday && kind && (lead.tasks ?? []).find(task=>task.kind===kind && task.state==='scheduled' && day.format(Date.parse(task.due))===today)
    return {lead:{...lead,risk:listing.risks[lead.id]},due,incomplete,...(task ? {label:kind==='meeting' ? 'Meeting' : 'Follow-up',dueAt:Date.parse(task.due)} : nextAction(lead,due,now,stage))}
  })
  const reviews=routing?.reviews ?? []
  const assignments=new Map(desk.leads.filter(l=>l.owner_id===user && !l.closed && !l.historical)
    .map(l=>[l.id,Math.max(l.attempt?Date.parse(l.attempt):0,l.connected?Date.parse(l.connected):0)]))
  const alerts=routing?.alerts.filter(a=>byId.has(a.lead) &&
    (a.kind!=='assigned' || (assignments.get(a.lead) ?? Infinity)<Date.parse(a.at))) ?? []
  const needsReview='/w/'+wid+'/crm/needs-review'
  const openEvent=(id:string,review?:string,tab?:string)=>review ? router.push(needsReview+'?lead='+id) : open(id,tab)
  const events=page==='crmCalendar' ? schedule(rows,now,zone,reviews).filter(event=>filter.as!=='meetings' || event.task?.kind==='meeting') : []
  const priorities:View[]=team ? ['unassigned','contact','late','high'] : ['late','followups','attempt','meetings','high']
  const views:View[]=isToday
    ? ['all',...priorities,...(team ? ['transfers','reviews','followups','meetings','attempt'] as const : ['contact'] as const),'medium','no_next','missing','whatsapp','attendance','feedback','new']
    : ['all','late','high','medium','untouched','untouched_me','no_next',...(viewer.scope==='assigned' ? [] : ['unassigned'] as const)]
  // These views are about one task, so their leads open on it.
  const firstTab=isToday && ['followups','meetings','attendance','feedback'].includes(filter.view ?? '') ? 'Tasks' : undefined
  const filtered=Object.keys(filter).some(key=>key!=='pipeline' && !display.includes(key as FilterKey))
  const table:TableState={path,size:listing.size,sort:filter.sort ?? '',usual:'',page:listing.page+1,kept:{},params:{},clear:undefined,
    href:({page='1',...change})=>path+filterQuery({...filter,...change},Number(page)-1)}
  const ownerName=(lead:Lead)=>lead.owner_id===user ? 'You' : lead.owner_id ? names.get(lead.owner_id) ?? 'Assigned' : 'Unassigned'
  const assignable=(lead:Lead)=>can('assign') && !lead.pending && !lead.legacy
  const removable=(lead:Lead)=>viewer.administrator || (can('delete') && (lead.owner_id===user || can('edit_team')))
  const marks=(lead:Lead)=>editable(lead,user,viewer.permissions) ? {tags:listing.tags ?? [],create:can('edit_team'),save} : undefined
  const pickRow=(lead:Lead)=>({id:lead.id,name:[lead.contact?.name || lead.source,lead.interest].filter(Boolean).join(' · ')})
  const bulk={noun:'lead',
    rows:leads.filter(lead=>assignable(lead) || editable(lead,user,viewer.permissions) || removable(lead)).map(pickRow),
    bar:<LeadBulkBar {...{wid,desk,user}} assign={can('assign')} move={can('edit')} create={can('edit_team')} remove={leads.some(removable)}/>,
  }
  function download() {
    setNotice('')
    start(async()=>{
      const data=await exportInquiries(wid,leads.map(lead=>lead.id)).catch(()=>null)
      if (typeof data==='string') return setNotice(data)
      if (!data) return setNotice('The list or your access changed. Refresh before exporting.')
      downloadCsv('inquiries.csv',leadCsv(data))
      saved('Inquiry export prepared.')
    })
  }
  const exporter=can('export') && <Button variant="outline" onClick={download} disabled={!leads.length || pending}>
    Export {leads.length} {leads.length===1?'inquiry':'inquiries'}
  </Button>
  const status=<div className={s.status} role="status">{reloading ? 'Loading the latest version…' : pending ? 'Saving…' : notice}
    {notice===leadChanged && !pending && <Button variant="outline" onClick={()=>reload(()=>{ setNotice('');router.refresh() })}>Load the latest version</Button>}</div>
  return <>
    <PageHeading title={label} description={description} action={can('create') && can('contacts') &&
      <Button onClick={()=>{setNotice('');setCreating(true)}}><Plus/>New lead</Button>}/>
    <BulkRows noun="lead" rows={deleted ? deleted.map(recoveryPick) : rowsOf.includes(page) && !board ? bulk.rows : []}><section className={s.desk}>
      {!creating && !shown && status}
      {gone && !shown && <p role="alert" className="action-error">This lead was moved or deleted, or you can no longer open it. The list shows the leads you can open now.</p>}
      {isToday && (reviews.length>0 || alerts.length>0) && <aside className="panel flex flex-wrap items-center gap-3 p-3 text-sm">
        {reviews.length>0 && <Link className="font-semibold underline underline-offset-4" href={needsReview+filterQuery({by:'assignments',team:filter.team})}>
          Needs review ({reviews.length})</Link>}
        {reviews.length>0 && <small>Oldest request · {Math.max(0,Math.floor((now-Date.parse(reviews[0].created))/60000))} min waiting</small>}
        {alerts.some(a=>a.kind==='escalated') && <span className="badge">Backup review due</span>}
        {alerts.filter(a=>a.kind==='assigned').slice(0,3).map(a=>
          <button key={a.lead} className="underline underline-offset-4" onClick={()=>open(a.lead)}>
            Assigned · {desk.leads.find(l=>l.id===a.lead)?.interest ?? time(a.at)}
          </button>)}
      </aside>}
      <FilterBar {...{wid,page,path,desk}} contacts={can('contacts')} history={can('history')} wide={team}
        recycle={canRecycle(viewer)} board={board} views={isToday || (page==='crmLeads' && !board && !deleted) ? views : undefined}>
        {board && config.pipelines.length>1 && <FormSelect hideLabel label="Pipeline" className={s.inlineSelect} value={pipeline.id}
          onValueChange={pipeline=>change({pipeline,stage:undefined})} options={config.pipelines.map(p=>({value:p.id,label:p.name}))}/>}
        {page==='crmCustomers' && exporter}
        {page==='crmCalendar' && <div className="segmented" role="group" aria-label="Show in the calendar">
          {([['','Everything'],['meetings','Meetings']] as const).map(([id,label])=><Link key={id} prefetch={false} scroll={false}
            aria-current={(filter.as ?? '')===id ? 'true' : undefined} href={path+filterQuery({...filter,as:id})}>{label}</Link>)}
        </div>}
        {!rowsOf.includes(page) && <small>{times}</small>}
      </FilterBar>
      {isToday && <ViewTiles {...{path,listing}} views={priorities}/>}
      {page==='crmLeads' && !board && <PhaseTabs {...{path,listing,config}}/>}
      {page==='crmCalendar' && listing.total>leads.length && <p className="panel p-3 text-sm" role="status">
        Showing the first {leads.length} of {listing.total.toLocaleString('en-GB')} leads this month. Add a filter to narrow the calendar.</p>}
      {page==='crmDeals' ? <DealsList {...{wid,desk,path,table,user,viewer,zone,open,link,save}} board={dealBoard} owner={ownerName}/> :
        page==='crmCustomers' ? <CustomersList {...{wid,leads,table,zone,link}} total={listing.total} owner={ownerName}/> :
        page==='crmCalendar' ? <Calendar key={filter.month} items={events} month={filter.month!} {...{today,zone}} go={month=>change({month})} open={openEvent}/> :
        board ? <PipelineBoard key={pipeline.id} {...{rows,listing,pipeline,user,names,pick,open,link,now,zone}}
          permissions={viewer.permissions} leadsPath={path}/> :
        deleted ? <DeletedLeads {...{wid,deleted,filter,listing,path}}/> :
      <Split on={isToday}><TablePanel fill label="Lead list">
        {/* A new page starts at its first lead. */}
        <ListRows key={filterQuery(filter,listing.page)} label="Leads" page={listing.page+1} size={listing.size} head={<>
          <BulkPickAll/>
          <small className={s.zone}>{times}</small>
          <div className={s.listTools}>
            {page==='crmLeads' && <>
              <FormSelect hideLabel label="Sort leads" className={s.inlineSelect} value={filter.sort ?? ''} onValueChange={sort=>change({sort})}
                options={Object.entries(sortLabels).map(([value,label])=>({value,label}))}/>
              {canRecycle(viewer) && <RecoveryLink wid={wid}/>}{exporter}</>}
            <DetailsMenu config={config} {...details}/>
          </div></>}
          foot={<><Pagination label="Lead pages" page={listing.page+1} total={listing.total} size={listing.size}
            href={n=>path+filterQuery(filter,n-1)} sizeHref={n=>path+filterQuery({...filter,size:String(n)})}/>
            {bulk.rows.length>0 && bulk.bar}</>}>
        {rows.map(row=>{
            const {lead}=row
            const edit=editable(lead,user,viewer.permissions) && !lead.closed && !(lead.pending && !lead.owner_id)
            const contact=edit && !!lead.contact && !lead.contact.optOut && (viewer.administrator || lead.owner_id===user)
            return <LeadRow key={lead.id} {...{row,wid,config,time,now,pick}} open={(id,tab=firstTab)=>open(id,tab)} link={link(lead.id,firstTab)} busy={busy.includes(lead.id)} hidden={details.hidden}
              owner={ownerName(lead)} ownerInitial={names.get(lead.owner_id ?? '')} label={marks(lead)}
              can={{edit,contact,whatsapp:contact && lead.owner_id===user && can('whatsapp'),move:!lead.legacy && movable(lead,user,viewer.permissions)}}
              remove={page==='crmLeads' && removable(lead)} pickable={bulk.rows.length>0} assign={assignable(lead) ? ()=>setAssigning(lead) : undefined}/>
          })}
        {!rows.length && <div className={s.empty}><h2>{filtered ? 'No matching records' : 'No leads yet'}</h2>
          <p>{viewer.scope!=='assigned' && shortNumber(filter.q) ? shortNumber(filter.q) : filtered ? 'Try another view or search.' : can('create') ? 'Create a lead to start tracking calls, follow-ups and outcomes.' : 'Your assigned leads will appear here.'}</p></div>}
        </ListRows></TablePanel>
      {isToday && <div className={'portal-scroll '+s.side} role="region" aria-label="Targets, people, clients and tasks" tabIndex={0}>
        {listing.people && <PeoplePanel people={listing.people} names={names} href={(view,owner)=>path+filterQuery({team:filter.team,view,owner})}/>}
        {targets && <TargetProgress wid={wid} data={targets} team={team}/>}
        {aside}
      </div>}
      </Split>}
      {isToday && !filtered && !listing.views.all && !viewer.administrator && viewer.builtin && <details>
        <CrmSummary>View sample worklist</CrmSummary><Worklist team={team}/></details>}
      <RecordSheet open={creating || (!!shown && shown!==closed)} busy={pending} status={status} close={()=>{ if (creating) { setNotice('');setCreating(false) } else close() }}>
        {creating ? <NewLead key="new" configured={routing?.configured} {...{desk,user,viewer,save}} from={detail} done={id=>{setCreating(false);go(id)}}/> :
          shown && shown!==detail?.id ? <OpeningLead lead={byId.get(shown)}/> :
          detail && <RecordPanel key={detail.id} start={recordTab?.id===detail.id ? recordTab.tab : undefined} deal={recordTab?.id===detail.id ? recordTab.deal : undefined} {...{wid,routing,storage,desk,user,viewer,save,pick}} lead={detail} add={()=>setCreating(true)}/>}
      </RecordSheet>
      <AssignSheet {...{wid,desk,user}} rows={assigning ? [pickRow(assigning)] : []} close={()=>setAssigning(undefined)}/>
    </section></BulkRows>
  </>
}
