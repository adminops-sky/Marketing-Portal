import Link from 'next/link'
import { AlarmClock, CalendarCheck, PhoneCall, Sparkles, UserPlus, type LucideIcon } from 'lucide-react'
import { filterQuery, viewLabels, type Filter, type View } from './filters'
import type { Desk } from './journey'
import { phaseColors, phaseOf, phases, type Phase } from './stages'
import s from './sales.module.css'

type Props = {path:string;listing:Desk['listing'];views:readonly View[]}
const count=new Intl.NumberFormat('en-GB')
const icons:Partial<Record<View,LucideIcon>>={overdue:AlarmClock,new:Sparkles,followups:PhoneCall,meetings:CalendarCheck,unassigned:UserPlus}

function viewHref(path:string,filter:Filter,view:View) {
  return path+filterQuery({...filter,view:view==='all' ? undefined : view})
}

// Counts cover every matching lead, not only the page on screen.
export function ViewTiles({path,listing,views}:Props) {
  const {filter}=listing
  return <nav className={s.tiles} aria-label="Priorities">
    {views.map(view=>{
      const Icon=icons[view]
      const active=filter.view===view
      return <Link key={view} prefetch={false} scroll={false} aria-current={active ? 'true' : undefined}
        data-alert={view==='overdue' && listing.views[view]>0 || undefined}
        href={viewHref(path,filter,active ? 'all' : view)}>
        <span>{Icon && <Icon size={16} aria-hidden/>}{viewLabels[view]}</span>
        <strong>{count.format(listing.views[view] ?? 0)}</strong>
      </Link>
    })}
  </nav>
}

export function ViewTabs({path,listing,views}:Props) {
  return <nav className={s.views} aria-label="Lead views">
    {views.map(view=><Link key={view} prefetch={false} scroll={false} href={viewHref(path,listing.filter,view)}
      aria-current={(listing.filter.view ?? 'all')===view ? 'true' : undefined}>
      {viewLabels[view]} <strong>{count.format(listing.views[view] ?? 0)}</strong>
    </Link>)}
  </nav>
}

const phaseIds=Object.keys(phases) as Phase[]

// Phases first, then the stages inside the chosen phase. Counts ignore the stage filter, so they stay comparable.
export function StageShortcuts({path,listing,config}:{path:string;listing:Desk['listing'];config:Desk['config']}) {
  const {filter}=listing
  const counts=new Map(listing.stages.map(row=>[row.pipeline+'/'+row.stage,row.count]))
  const pipelines=config.pipelines.filter(p=>!filter.pipeline || p.id===filter.pipeline)
  const stages=pipelines.flatMap(p=>p.stages.map(stage=>({...stage,pipeline:p,phase:phaseOf(stage),count:counts.get(p.id+'/'+stage.id) ?? 0})))
  const selected=stages.find(stage=>stage.id===filter.stage)
  const phase=selected?.phase ?? phaseIds.find(id=>'phase:'+id===filter.stage)
  const total=(rows:typeof stages)=>rows.reduce((sum,row)=>sum+row.count,0)
  const href=(stage?:string,pipeline=filter.pipeline)=>path+filterQuery({...filter,pipeline,stage})
  return <>
    <nav className={s.phases} aria-label="Phases">
      <Link prefetch={false} scroll={false} aria-current={!filter.stage ? 'true' : undefined} href={href()}>
        <span>All leads</span><strong>{count.format(total(stages))}</strong></Link>
      {phaseIds.map(id=>{
        const rows=stages.filter(stage=>stage.phase===id)
        return rows.length>0 && <Link key={id} prefetch={false} scroll={false} aria-current={phase===id ? 'true' : undefined}
          href={href('phase:'+id)} style={{'--stage':phaseColors[id]} as React.CSSProperties}>
          <span>{phases[id]}</span><strong>{count.format(total(rows))}</strong></Link>
      })}
    </nav>
    {phase && pipelines.map(p=><nav key={p.id} className={s.views} aria-label={p.name+' stages'}>
      {config.pipelines.length>1 && <h2 className={s.pipelineName}><bdi>{p.name}</bdi></h2>}
      {stages.filter(stage=>stage.pipeline===p && stage.phase===phase).map(stage=>{
        const active=filter.stage===stage.id && (filter.pipeline===p.id || config.pipelines.length===1)
        return <Link key={stage.id} prefetch={false} scroll={false} aria-current={active ? 'true' : undefined}
          href={active ? href() : href(stage.id,config.pipelines.length>1 ? p.id : undefined)}>
          <span aria-hidden className="chart-key" style={{background:stage.color}}/><bdi>{stage.name}</bdi> <strong>{count.format(stage.count)}</strong>
        </Link>
      })}
    </nav>)}
  </>
}
