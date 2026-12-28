'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Columns3, List, ListFilter, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DatePickerField } from '@/components/ui/date-picker'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { saveFilter } from './actions'
import { dealStage, dealStages } from './deal-stages'
import { saved, useActionError } from './feedback'
import { dateRanges, dealRanges, describeRange, display, dueLabels, filterQuery, flagLabels, formFilter, periods, ratingLabels, stateLabels, type Filter, type FilterKey, type View } from './filters'
import type { Desk } from './journey'
import { Rating } from './labels'
import type { SalesPage } from './pages'
import { StageMenu, ViewMenu } from './lead-views'
import { byPhase, phases, type Phase } from './stages'
import s from './sales.module.css'

const saveable:readonly SalesPage[]=['crmLeads','crmDeals']

export function FilterBar({wid,page,path,desk,contacts,history,wide,recycle,board,views,children}:{
  wid:string; page:SalesPage; path:string; desk:Desk; contacts:boolean; history:boolean; wide:boolean; views?:View[]; children?:React.ReactNode
  /** May find and restore deleted leads. */
  recycle:boolean
  /** The leads page drawn as columns: one pipeline, and only open leads. */
  board:boolean
}) {
  const router=useRouter()
  const {listing,config,staff,clients=[]}=desk
  const {filter}=listing
  const [open,setOpen]=useState(false)
  const [pending,start]=useTransition()
  const [error,setError]=useActionError()
  const today=page==='crmToday'
  // Databases without migration 20261226170000 send no interests and reject the filters it added, so those stay hidden.
  const extended=!!listing.interests
  const past=extended && history
  const deals=page==='crmDeals', leads=page==='crmLeads'
  const dealBoard=deals && filter.as==='board'
  const go=(next:Filter)=>start(()=>router.push(path+filterQuery(next),{scroll:false}))
  const pipeline=config.pipelines.find(p=>p.id===filter.pipeline) ?? (config.pipelines.length===1 ? config.pipelines[0] : undefined)
  const owner=(id:string)=>id==='me' ? 'Me' : id==='none' ? 'Unassigned' : staff.find(m=>m.id===id)?.name ?? 'Former member'
  const client=(id:string)=>clients.find(item=>item.id===id)?.name ?? 'Not in your list'
  const stages=[...new Map(config.pipelines.flatMap(p=>p.stages).map(st=>[st.id,st.name]))]
  const describe:Partial<Record<FilterKey,(value:string)=>string>>={
    client:v=>'Client: '+client(v), team:v=>'Assignees Groups: '+v, source:v=>'Sources: '+v, reason:v=>'Reason: '+v, state:v=>stateLabels[v] ?? v, deal:v=>'Deal stage: '+(dealStage(v)?.name ?? v),
    rating:v=>'Rating: '+v.split(',').map(id=>ratingLabels[id] ?? 'No rating').join(', '), tag:v=>'Tags: '+v.split(',').join(', '), sourced_by:v=>'Source Added By: '+owner(v),
    owner:v=>'Assignees: '+owner(v), quiet:v=>'No Activity Since: '+describeRange(v+'..'+v),
    previous:v=>'Assigned from: '+owner(v), creator:v=>'Creators: '+owner(v), interest:v=>'Interests: '+v, campaign:v=>'Campaigns: '+v,
    due:v=>'Due Type: '+(dueLabels[v] ?? v), from:v=>'From Stages: '+(stages.find(([id])=>id===v)?.[1] ?? v),
    ...(board ? {} : {pipeline:v=>config.pipelines.find(p=>p.id===v)?.name ?? v}),
    stage:v=>'Stages: '+(v.startsWith('phase:') ? phases[v.slice(6) as Phase] ?? v : (pipeline ?? config.pipelines.find(p=>p.stages.some(st=>st.id===v)))?.stages.find(st=>st.id===v)?.name ?? v),
    ...Object.fromEntries(Object.entries({...dateRanges,...dealRanges}).map(([key,label])=>[key,(v:string)=>label+': '+describeRange(v)])),
  }
  const people=staff.map(m=>[m.id,m.name] as [string,string])
  const flags=filter.has?.split(',') ?? []
  const chips=[...(Object.keys(describe) as FilterKey[]).filter(key=>filter[key] && !(wide && key==='owner' && filter.owner==='me'))
    .map(key=>({text:describe[key]!(filter[key]!),without:{[key]:undefined,...(key==='pipeline' && {stage:undefined})}})),
    ...flags.map(flag=>({text:flagLabels[flag] ?? flag,without:{has:flags.filter(other=>other!==flag).join(',')}}))]
  const clear:Filter={...Object.fromEntries(display.map(key=>[key,filter[key]])),pipeline:board ? filter.pipeline : undefined}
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
      {today && listing.teams.length>1 && <FormSelect hideLabel label="Filter by team" className={s.inlineSelect} value={filter.team ?? ''} disabled={pending}
        onValueChange={team=>go({...filter,team})} options={[{value:'',label:'All teams'},...listing.teams.map(option)]}/>}
      {(deals || leads && filter.state!=='deleted') && <div className="segmented" role="group" aria-label="Show as">
        {([['','List',List],['board','Board',Columns3]] as const).map(([id,label,Icon])=>
          <Link key={id} className="gap-1.5" prefetch={false} scroll={false} aria-current={(filter.as ?? '')===id ? 'true' : undefined}
            // The leads board always names its pipeline. With one pipeline that is no choice to keep. The deals board shows every stage.
            href={path+filterQuery({...filter,as:id,...(deals ? id && {deal:undefined,state:undefined} : {pipeline:config.pipelines.length>1 ? filter.pipeline : undefined})})}><Icon size={15} aria-hidden/><span className="max-sm:sr-only">{label}</span></Link>)}
      </div>}
      {views && <ViewMenu {...{path,listing,views}}/>}
      {leads && !board && <StageMenu {...{path,listing,config}}/>}
      {!today && <Button variant="outline" onClick={()=>setOpen(true)}><ListFilter aria-hidden/>Filters{chips.length>0 && ' · '+chips.length}</Button>}
      {children}
    </div>
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3 empty:hidden">
    {(chips.length>0 || active) && <ul className="flex flex-wrap items-center gap-2" aria-label="Active filters">
      {chips.map(({text,without})=><li key={text}><Link className="badge gap-1.5 normal-case!" prefetch={false} scroll={false}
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
        <Input name="name" required maxLength={60} pattern=".*\S.*" className="max-w-44" aria-label="Filter name" placeholder="Name this filter"/>
        <Button type="submit" variant="outline" disabled={pending}>Save filter</Button>
      </form>}
    </div>}
    </div>
    {error && <p role="alert" className="action-error">{error}</p>}
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent className={s.sheet}>
        <form key={filterQuery(filter)} className={s.content+' '+s.form} onSubmit={event=>{
          event.preventDefault()
          setOpen(false)
          go({q:filter.q,view:filter.view,...Object.fromEntries(display.map(key=>[key,filter[key]])),
            // Links from the board and reports set these two. Only Deals shows a control for both.
            ...(!deals && {qualified:filter.qualified}),...((board || !leads && !deals) && {state:filter.state}),...formFilter(new FormData(event.currentTarget))})
        }}>
          <SheetHeader><SheetTitle>Filters</SheetTitle><SheetDescription>Dates use workspace time and include both days.</SheetDescription></SheetHeader>
          <fieldset><legend>Lead</legend><div className={s.pair}>
            <StageFields config={config} filter={filter} board={board}/>
            {leads && !board && <Choice label="Status" name="state" value={filter.state} any="Any status"
              options={Object.entries(stateLabels).filter(([id])=>id!=='deleted' || recycle)}/>}
            {(clients.length>0 || filter.client) && <Choice label="Client" name="client" value={filter.client} any="Any client"
              options={[...new Set([...clients.map(({id})=>id),...(filter.client ? [filter.client] : [])])].map(id=>[id,client(id)])}/>}
            {listing.interests && <Choice label="Interests" name="interest" value={filter.interest} options={listing.interests.map(v=>[v,v])}/>}
            {extended && <Choice label="Due Type" name="due" value={filter.due} options={Object.entries(dueLabels)}/>}
            {past && <Choice label="From Stages" name="from" value={filter.from} options={stages}/>}
          </div></fieldset>
          <fieldset><legend>Rating</legend><div className={s.checks}>
            {[...Object.keys(ratingLabels),'none'].map(id=><label key={id} className={s.check}><Checkbox name="rating" value={id} defaultChecked={filter.rating?.split(',').includes(id)}/>
              {id==='none' ? 'No rating' : <Rating value={id}/>}</label>)}
          </div></fieldset>
          {!!listing.tags?.length && <fieldset><legend>Tags</legend><p className="mb-2 text-xs text-muted-foreground">Finds leads with any of the tags you choose.</p><div className={s.checks+' '+s.tagList}>
            {listing.tags.map(tag=><label key={tag} className={s.check}><Checkbox name="tag" value={tag} defaultChecked={filter.tag?.toLowerCase().split(',').includes(tag.toLowerCase())}/><bdi>{tag}</bdi></label>)}
          </div></fieldset>}
          {(wide || listing.teams.length>1) && <fieldset><legend>People</legend><div className={s.pair}>
            {wide && <Choice label="Assignees" name="owner" value={filter.owner} any="My Team" options={[['me','Me'],['none','Unassigned'],...people]}/>}
            {listing.teams.length>1 && <Choice label="Assignees Groups" name="team" value={filter.team} any="All groups" options={listing.teams.map(v=>[v,v])}/>}
            {wide && past && <Choice label="Assigned from" name="previous" value={filter.previous} options={people}/>}
            {wide && past && <Choice label="Creators" name="creator" value={filter.creator} options={people}/>}
          </div></fieldset>}
          <fieldset><legend>Source</legend><div className={s.pair}>
            <Choice label="Sources" name="source" value={filter.source} any="All sources" options={listing.sources.map(v=>[v,v])}/>
            {past && <label className="field">Campaigns<Input name="campaign" maxLength={200} defaultValue={filter.campaign} placeholder="Any part of the name"/></label>}
            {wide && past && <Choice label="Source Added By" name="sourced_by" value={filter.sourced_by} options={people}/>}
            <Range name="sourced" label={dateRanges.sourced} value={filter.sourced ?? ''}/>
          </div></fieldset>
          {deals && <fieldset><legend>Deal</legend><div className="grid gap-3">
            {!dealBoard && <div className={s.pair}>
              <Choice label="Deal stage" name="deal" value={filter.deal} any="Any stage" options={dealStages.map(stage=>[stage.id,stage.name])}/>
              <Choice label="Deal status" name="state" value={filter.state} any="Any status" options={['open','won','lost'].map(id=>[id,stateLabels[id]])}/>
            </div>}
            <label className="field">Loss reason<Input name="reason" maxLength={200} defaultValue={filter.reason} placeholder="Budget, location…"/></label>
            <Ranges labels={dealRanges} filter={filter}/>
          </div></fieldset>}
          <fieldset><legend>Dates</legend><div className="grid gap-3">
            <Ranges labels={Object.fromEntries(Object.entries(dateRanges).filter(([key])=>key!=='sourced' && (past || !['last','feedback'].includes(key))))} filter={filter}/>
            <DatePickerField label="No Activity Since" name="quiet" defaultValue={filter.quiet}/>
          </div></fieldset>
          {extended && <fieldset><legend>Only leads that match</legend><div className={s.checks}>
            {Object.entries(flagLabels).filter(([id])=>history || !id.endsWith('whatsapp')).map(([id,label])=><label key={id} className={s.check}>
              <Checkbox name="has" value={id} defaultChecked={flags.includes(id)}/>{label}</label>)}
          </div></fieldset>}
          <div className={s.actions}>
            <Button type="submit">Apply filters</Button>
            <Button variant="outline" onClick={()=>{setOpen(false);go({...clear,q:filter.q})}}>Clear all</Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  </div>
}

const option=(value:string)=>({value,label:value})

function Choice({options,value,any='Any',...field}:{label:string;name:string;value?:string;any?:string;options:[string,string][]}) {
  // A shared or saved filter can hold a value that is no longer in the list.
  const known=!value || options.some(([id])=>id===value)
  return <FormSelect {...field} defaultValue={value ?? ''} options={[{value:'',label:any},...(known ? [] : [option(value)]),...options.map(([value,label])=>({value,label}))]}/>
}

function StageFields({config,filter,board}:{config:Desk['config'];filter:Filter;board:boolean}) {
  const [pipeline,setPipeline]=useState(filter.pipeline ?? (config.pipelines.length===1 ? config.pipelines[0].id : ''))
  const stages=config.pipelines.find(p=>p.id===pipeline)?.stages
  if (board) return <input type="hidden" name="pipeline" value={pipeline}/>
  return <>
    {config.pipelines.length>1 && <FormSelect label="Pipeline" name="pipeline" value={pipeline} onValueChange={setPipeline}
      options={[{value:'',label:'All pipelines'},...config.pipelines.map(p=>({value:p.id,label:p.name}))]}/>}
    {stages && <FormSelect key={pipeline} label="Stages" name="stage" defaultValue={filter.stage ?? ''} options={[{value:'',label:'Any stage'},
      ...byPhase(stages).flatMap(group=>[{value:'phase:'+group.phase,label:'Any '+phases[group.phase].toLowerCase()+' stage'},
        ...group.stages.map(st=>({value:st.id,label:st.name,detail:phases[group.phase]}))])]}/>}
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
    <FormSelect label={label} name={custom ? undefined : name} value={choice} onValueChange={setChoice}
      options={[{value:'',label:'Any time'},...Object.entries(periods).map(([value,label])=>({value,label})),{value:'custom',label:'Choose dates…'}]}/>
    {custom && <div className={s.pair}>
      <DatePickerField label={label+' from'} name={name+'.from'} defaultValue={from}/>
      <DatePickerField label={label+' to'} name={name+'.to'} defaultValue={to}/>
    </div>}
  </div>
}
