'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ListFilter, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DatePickerField } from '@/components/ui/date-picker'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { saveFilter } from './actions'
import { saved, useActionError } from './feedback'
import { dateRanges, dealRanges, describeRange, dueLabels, filterQuery, flagLabels, formFilter, periods, sortLabels, stateLabels, type Filter, type FilterKey } from './filters'
import type { Desk } from './journey'
import type { SalesPage } from './pages'
import { byPhase, phases, type Phase } from './stages'
import s from './sales.module.css'

const saveable:readonly SalesPage[]=['crmLeads','crmDeals']

export function FilterBar({wid,page,path,desk,contacts,history,wide,children}:{
  wid:string; page:SalesPage; path:string; desk:Desk; contacts:boolean; history:boolean; wide:boolean; children?:React.ReactNode
}) {
  const router=useRouter()
  const {listing,config,staff}=desk
  const {filter}=listing
  const [open,setOpen]=useState(false)
  const [pending,start]=useTransition()
  const [error,setError]=useActionError()
  const today=page==='crmToday' || page==='crmTeamToday'
  // Databases without migration 20261226170000 send no interests and reject the filters it added, so those stay hidden.
  const extended=!!listing.interests
  const past=extended && history
  const deals=page==='crmDeals'
  const go=(next:Filter)=>start(()=>router.push(path+filterQuery(next),{scroll:false}))
  const pipeline=config.pipelines.find(p=>p.id===filter.pipeline) ?? (config.pipelines.length===1 ? config.pipelines[0] : undefined)
  const owner=(id:string)=>id==='me' ? 'Me' : id==='none' ? 'Unassigned' : staff.find(m=>m.id===id)?.name ?? 'Former member'
  const stages=[...new Map(config.pipelines.flatMap(p=>p.stages).map(st=>[st.id,st.name]))]
  const describe:Partial<Record<FilterKey,(value:string)=>string>>={
    team:v=>'Assignees Groups: '+v, source:v=>'Sources: '+v, reason:v=>'Reason: '+v, state:v=>stateLabels[v] ?? v,
    owner:v=>'Assignees: '+owner(v), quiet:v=>'No Activity Since: '+describeRange(v+'..'+v),
    previous:v=>'Assigned from: '+owner(v), creator:v=>'Creators: '+owner(v), interest:v=>'Interests: '+v, campaign:v=>'Campaigns: '+v,
    due:v=>'Due Type: '+(dueLabels[v] ?? v), from:v=>'From Stages: '+(stages.find(([id])=>id===v)?.[1] ?? v),
    ...(page==='crmPipeline' ? {} : {pipeline:v=>config.pipelines.find(p=>p.id===v)?.name ?? v}),
    stage:v=>'Stages: '+(v.startsWith('phase:') ? phases[v.slice(6) as Phase] ?? v : (pipeline ?? config.pipelines.find(p=>p.stages.some(st=>st.id===v)))?.stages.find(st=>st.id===v)?.name ?? v),
    ...Object.fromEntries(Object.entries({...dateRanges,...dealRanges}).map(([key,label])=>[key,(v:string)=>label+': '+describeRange(v)])),
  }
  const people=staff.map(m=>[m.id,m.name] as [string,string])
  const flags=filter.has?.split(',') ?? []
  const chips=[...(Object.keys(describe) as FilterKey[]).filter(key=>filter[key] && !(wide && key==='owner' && filter.owner==='me'))
    .map(key=>({text:describe[key]!(filter[key]!),without:{[key]:undefined,...(key==='pipeline' && {stage:undefined})}})),
    ...flags.map(flag=>({text:flagLabels[flag] ?? flag,without:{has:flags.filter(other=>other!==flag).join(',')}}))]
  const clear:Filter={pipeline:page==='crmPipeline' ? filter.pipeline : undefined,month:filter.month,sort:filter.sort,size:filter.size}
  const active=Object.keys(filter).some(key=>filter[key as FilterKey] && !(key in clear && clear[key as FilterKey]))

  function change(cmd:Parameters<typeof saveFilter>[1],message:string) {
    setError()
    start(async()=>{
      const failure=await saveFilter(wid,cmd).catch(()=>'Could not confirm the change. Refresh and try again.')
      if (failure) setError(failure)
      else saved(message)
    })
  }

  return <div className="grid gap-3" aria-busy={pending}>
    <div className={s.toolbar}>
      <form key={filter.q ?? ''} className={s.search} action={path} role="search" onSubmit={event=>{
        event.preventDefault()
        go({...filter,q:String(new FormData(event.currentTarget).get('q') ?? '').trim()})
      }}>
        <input name="q" type="search" aria-label="Search visible leads" maxLength={120} defaultValue={filter.q}
          placeholder={contacts ? 'Name, phone, interest or source' : 'Interest or source'}/>
        <Button type="submit" size="icon" variant="outline" aria-label="Search"><Search aria-hidden/></Button>
      </form>
      {wide && <div className="segmented" role="group" aria-label="Assignees">
        {([['me','Me'],['','My Team']] as const).map(([id,label])=>
          <Link key={id} prefetch={false} scroll={false} aria-current={(filter.owner ?? '')===id ? 'true' : undefined}
            href={path+filterQuery({...filter,owner:id})}>{label}</Link>)}
      </div>}
      {today && listing.teams.length>1 && <select aria-label="Filter by group" value={filter.team ?? ''} disabled={pending}
        onChange={event=>go({...filter,team:event.target.value})}>
        <option value="">All groups</option>{listing.teams.map(t=><option key={t}>{t}</option>)}
      </select>}
      {!today && <Button variant="outline" onClick={()=>setOpen(true)}><ListFilter aria-hidden/>Filters{chips.length>0 && ' · '+chips.length}</Button>}
      {page==='crmLeads' && <select aria-label="Sort leads" value={filter.sort ?? ''} disabled={pending} onChange={event=>go({...filter,sort:event.target.value})}>
        {Object.entries(sortLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select>}
      {children}
    </div>
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3 empty:hidden">
    {(chips.length>0 || active) && <ul className="flex flex-wrap items-center gap-2" aria-label="Active filters">
      {chips.map(({text,without})=><li key={text}><Link className="badge gap-1.5 normal-case" prefetch={false} scroll={false}
        aria-label={'Remove filter '+text} href={path+filterQuery({...filter,...without})}>
        <bdi>{text}</bdi><X size={13} aria-hidden/></Link></li>)}
      {active && <li><Link className="quiet-link text-sm" scroll={false} href={path+filterQuery(clear)}>Clear filters</Link></li>}
    </ul>}
    {saveable.includes(page) && (listing.saved.length>0 || active) && <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      {listing.saved.length>0 && <ul className="flex flex-wrap items-center gap-2" aria-label="Saved filters">
        <li className="text-muted-foreground" aria-hidden>Saved</li>
        {listing.saved.map(item=>({...item,href:filterQuery({...item.filter,size:filter.size})})).map(item=><li key={item.id} className="inline-flex items-center border">
          <Link className="px-2.5 py-1.5 hover:bg-muted aria-[current]:bg-accent aria-[current]:font-semibold" prefetch={false} scroll={false}
            aria-current={item.href===filterQuery(filter) ? 'true' : undefined} href={path+item.href}><bdi>{item.name}</bdi></Link>
          <Button size="icon" variant="ghost" disabled={pending} aria-label={'Delete saved filter '+item.name}
            onClick={()=>change({kind:'delete',id:item.id},'Filter deleted.')}><X aria-hidden/></Button>
        </li>)}
      </ul>}
      {active && <form className="flex items-center gap-2" onSubmit={event=>{
        event.preventDefault()
        change({kind:'save',page,name:String(new FormData(event.currentTarget).get('name')).trim(),filter:{...filter,size:undefined}},'Filter saved.')
      }}>
        <input name="name" required maxLength={60} pattern=".*\S.*" className="max-w-44" aria-label="Filter name" placeholder="Name this filter"/>
        <Button type="submit" variant="outline" disabled={pending}>Save filter</Button>
      </form>}
    </div>}
    </div>
    {error && <p role="alert">{error}</p>}
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent className={s.sheet}>
        <form className={s.content+' '+s.form} onSubmit={event=>{
          event.preventDefault()
          setOpen(false)
          go({q:filter.q,view:filter.view,month:filter.month,sort:filter.sort,size:filter.size,
            // Links from Pipeline and reports set these two, and only Deals shows a control for them.
            ...(!deals && {state:filter.state,qualified:filter.qualified}),...formFilter(new FormData(event.currentTarget))})
        }}>
          <SheetHeader><SheetTitle>Filters</SheetTitle><SheetDescription>Dates use workspace time and include both days.</SheetDescription></SheetHeader>
          <div className={s.pair}>
            <StageFields config={config} filter={filter} board={page==='crmPipeline'}/>
            {wide && <label>Assignees<select name="owner" defaultValue={filter.owner}>
              <option value="">My Team</option><option value="me">Me</option><option value="none">Unassigned</option>
              {staff.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>}
            {wide && past && <Choice label="Assigned from" name="previous" value={filter.previous} options={people}/>}
            {listing.teams.length>1 && <label>Assignees Groups<select name="team" defaultValue={filter.team}>
              <option value="">All groups</option>{listing.teams.map(t=><option key={t}>{t}</option>)}</select></label>}
            <label>Sources<select name="source" defaultValue={filter.source}>
              <option value="">All sources</option>{listing.sources.map(v=><option key={v}>{v}</option>)}</select></label>
            {listing.interests && <Choice label="Interests" name="interest" value={filter.interest} options={listing.interests.map(v=>[v,v])}/>}
            {extended && <Choice label="Due Type" name="due" value={filter.due} options={Object.entries(dueLabels)}/>}
            {wide && past && <Choice label="Creators" name="creator" value={filter.creator} options={people}/>}
            {past && <label>Campaigns<input name="campaign" maxLength={200} defaultValue={filter.campaign} placeholder="Any part of the name"/></label>}
            {past && <Choice label="From Stages" name="from" value={filter.from} options={stages}/>}
            {deals && <label>Status<select name="state" defaultValue={filter.state}>
              <option value="">Any status</option>{Object.entries(stateLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>}
          </div>
          {deals && <>
            <label>Outcome reason<input name="reason" maxLength={200} defaultValue={filter.reason} placeholder="Budget, location…"/></label>
            <Ranges labels={dealRanges} filter={filter}/>
          </>}
          <Ranges labels={Object.fromEntries(Object.entries(dateRanges).filter(([key])=>past || !['last','feedback'].includes(key)))} filter={filter}/>
          {extended && <fieldset><legend>Only leads that match</legend><div className={s.pair}>
            {Object.entries(flagLabels).filter(([id])=>history || !id.endsWith('whatsapp')).map(([id,label])=><label key={id} className={s.check}>
              <input type="checkbox" name="has" value={id} defaultChecked={flags.includes(id)}/>{label}</label>)}
          </div></fieldset>}
          <DatePickerField label="No Activity Since" name="quiet" defaultValue={filter.quiet}/>
          <div className={s.actions}>
            <Button type="submit">Apply filters</Button>
            <Button variant="outline" onClick={()=>{setOpen(false);go({...clear,q:filter.q})}}>Clear all</Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  </div>
}

function Choice({label,name,value,options}:{label:string;name:string;value?:string;options:[string,string][]}) {
  return <label>{label}<select name={name} defaultValue={value}>
    <option value="">Any</option>{options.map(([id,text])=><option key={id} value={id}>{text}</option>)}</select></label>
}

function StageFields({config,filter,board}:{config:Desk['config'];filter:Filter;board:boolean}) {
  const [pipeline,setPipeline]=useState(filter.pipeline ?? (config.pipelines.length===1 ? config.pipelines[0].id : ''))
  const stages=config.pipelines.find(p=>p.id===pipeline)?.stages
  if (board) return <input type="hidden" name="pipeline" value={pipeline}/>
  return <>
    {config.pipelines.length>1 && <label>Pipeline<select name="pipeline" value={pipeline} onChange={event=>setPipeline(event.target.value)}>
      <option value="">All pipelines</option>{config.pipelines.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
    {stages && <label>Stages<select key={pipeline} name="stage" defaultValue={filter.stage}>
      <option value="">Any stage</option>{byPhase(stages).map(group=><optgroup key={group.phase} label={phases[group.phase]}>
        <option value={'phase:'+group.phase}>Any {phases[group.phase].toLowerCase()} stage</option>
        {group.stages.map(st=><option key={st.id} value={st.id}>{st.name}</option>)}</optgroup>)}</select></label>}
  </>
}

function Ranges({labels,filter}:{labels:Record<string,string>;filter:Filter}) {
  return <div className={s.pair}>{Object.entries(labels).map(([key,label])=>
    <Range key={key} name={key} label={label} value={filter[key as FilterKey] ?? ''}/>)}</div>
}

function Range({name,label,value}:{name:string;label:string;value:string}) {
  const [choice,setChoice]=useState(value.includes('..') ? 'custom' : value)
  const [from,to]=value.includes('..') ? value.split('..') : []
  const custom=choice==='custom'
  return <div className={custom ? 'col-span-full grid gap-3' : undefined}>
    <label>{label}<select name={custom ? undefined : name} value={choice} onChange={event=>setChoice(event.target.value)}>
      <option value="">Any time</option>{Object.entries(periods).map(([id,text])=><option key={id} value={id}>{text}</option>)}
      <option value="custom">Choose dates…</option></select></label>
    {custom && <div className={s.pair}>
      <DatePickerField label={label+' from'} name={name+'.from'} defaultValue={from}/>
      <DatePickerField label={label+' to'} name={name+'.to'} defaultValue={to}/>
    </div>}
  </div>
}
