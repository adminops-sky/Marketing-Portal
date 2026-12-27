import Link from 'next/link'
import { AlarmClock, CalendarCheck, ChevronDown, PhoneCall, PhoneOff, Sparkles, TriangleAlert, UserPlus, type LucideIcon } from 'lucide-react'
import { PendingLink } from '@/components/pending-link'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuLink, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { filterQuery, viewLabels, type Filter, type View } from './filters'
import type { Desk } from './journey'
import { byPhase, phaseColors, phaseOf, phases, type Phase } from './stages'
import s from './sales.module.css'

type Props = {path:string;listing:Desk['listing'];views:readonly View[]}
const count=new Intl.NumberFormat('en-GB')
const icons:Partial<Record<View,LucideIcon>>={late:AlarmClock,followups:PhoneCall,attempt:Sparkles,meetings:CalendarCheck,high:TriangleAlert,unassigned:UserPlus,contact:PhoneOff}

function viewHref(path:string,filter:Filter,view:View) {
  return path+filterQuery({...filter,view:view==='all' ? undefined : view})
}

// Counts cover every matching lead, not only the page on screen.
export function ViewTiles({path,listing,views}:Props) {
  const {filter}=listing
  return <nav className={s.tiles} data-inline aria-label="Priorities">
    {views.map(view=>{
      const Icon=icons[view]
      const active=filter.view===view
      return <Link key={view} prefetch={false} scroll={false} aria-current={active ? 'true' : undefined}
        href={viewHref(path,filter,active ? 'all' : view)}>
        <span>{Icon && <Icon size={16} aria-hidden/>}{viewLabels[view]}</span>
        <strong>{count.format(listing.views[view] ?? 0)}</strong>
      </Link>
    })}
  </nav>
}

type Choice={id:string;label:string;count:number;href:string;color?:string}

/** One filter with the number of leads behind every choice. */
function CountMenu({label,value,groups}:{label:string;value?:string;groups:{label?:string;choices:Choice[]}[]}) {
  const all=groups.flatMap(group=>group.choices)
  const current=all.find(choice=>choice.id===value) ?? all[0]
  return <DropdownMenu>
    <DropdownMenuTrigger className={'filter-trigger '+s.countTrigger} data-active={current!==all[0] || undefined}>
      <span>{label}</span><bdi className="filter-value">{current.label}</bdi><strong>{count.format(current.count)}</strong><ChevronDown size={16} aria-hidden/>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" className={s.countMenu}>
      {groups.map(group=><DropdownMenuGroup key={group.label ?? ''}>
        {group.label && <DropdownMenuLabel className="menu-caption">{group.label}</DropdownMenuLabel>}
        {group.choices.map(choice=><DropdownMenuLink key={choice.id} className="menu-item" closeOnClick aria-current={choice===current ? 'page' : undefined}
          data-empty={!choice.count || undefined} render={<Link prefetch={false} scroll={false} href={choice.href}/>}>
          {choice.color && <span aria-hidden className="chart-key" style={{background:choice.color}}/>}
          <bdi className="menu-item-label">{choice.label}</bdi><strong>{count.format(choice.count)}</strong>
        </DropdownMenuLink>)}
      </DropdownMenuGroup>)}
    </DropdownMenuContent>
  </DropdownMenu>
}

export function ViewMenu({path,listing,views}:Props) {
  return <CountMenu label="View" value={listing.filter.view} groups={[{choices:views.map(view=>
    ({id:view,label:viewLabels[view],count:listing.views[view] ?? 0,href:viewHref(path,listing.filter,view)}))}]}/>
}

const phaseIds=Object.keys(phases) as Phase[]
type StageProps={path:string;listing:Desk['listing'];config:Desk['config']}

// Counts ignore the stage filter, so they stay comparable.
function stageCounts({path,listing,config}:StageProps) {
  const {filter}=listing
  const counts=new Map(listing.stages.map(row=>[row.pipeline+'/'+row.stage,row.count]))
  const pipelines=config.pipelines.filter(p=>!filter.pipeline || p.id===filter.pipeline)
    .map(p=>({...p,stages:p.stages.map(stage=>({...stage,pipeline:p.id,phase:phaseOf(stage),count:counts.get(p.id+'/'+stage.id) ?? 0}))}))
  const stages=pipelines.flatMap(p=>p.stages)
  const total=(phase?:Phase)=>stages.reduce((sum,row)=>phase && row.phase!==phase ? sum : sum+row.count,0)
  const href=(stage?:string,pipeline=filter.pipeline)=>path+filterQuery({...filter,pipeline,stage})
  return {filter,pipelines,stages,total,href}
}

export function PhaseTabs(props:StageProps) {
  const {filter,stages,total,href}=stageCounts(props)
  const phase=stages.find(stage=>stage.id===filter.stage)?.phase ?? phaseIds.find(id=>'phase:'+id===filter.stage)
  return <nav className={s.phases} aria-label="Phases">
    <PendingLink prefetch={false} scroll={false} aria-current={!filter.stage ? 'true' : undefined} href={href()}>
      <span>All leads</span><strong>{count.format(total())}</strong></PendingLink>
    {phaseIds.filter(id=>stages.some(stage=>stage.phase===id)).map(id=>
      <PendingLink key={id} prefetch={false} scroll={false} aria-current={phase===id ? 'true' : undefined}
        href={href('phase:'+id)} style={{'--stage':phaseColors[id]} as React.CSSProperties}>
        <span>{phases[id]}</span><strong>{count.format(total(id))}</strong></PendingLink>)}
  </nav>
}

export function StageMenu(props:StageProps) {
  const {filter,pipelines,total,href}=stageCounts(props)
  const several=props.config.pipelines.length>1
  const id=(pipeline:string,stage:string)=>stage.startsWith('phase:') ? stage : pipeline+'/'+stage
  const home=filter.pipeline ?? pipelines.find(p=>p.stages.some(stage=>stage.id===filter.stage))?.id ?? ''
  const chosen=phaseIds.find(phase=>'phase:'+phase===filter.stage)
  return <CountMenu label="Stages" value={filter.stage && id(home,filter.stage)} groups={[
    {choices:[{id:'',label:'Any stage',count:total(),href:href()},
      ...(chosen ? [{id:'phase:'+chosen,label:phases[chosen],count:total(chosen),href:href('phase:'+chosen)}] : [])]},
    ...pipelines.flatMap(p=>byPhase(p.stages).map(group=>({label:(several ? p.name+' · ' : '')+phases[group.phase],
      choices:group.stages.map(stage=>({id:id(p.id,stage.id),label:stage.name,color:stage.color,count:stage.count,
        href:href(stage.id,several ? p.id : filter.pipeline)}))}))),
  ]}/>
}
