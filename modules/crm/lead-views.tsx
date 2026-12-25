import Link from 'next/link'
import { AlarmClock, CalendarCheck, PhoneCall, Sparkles, UserPlus, type LucideIcon } from 'lucide-react'
import { filterQuery, viewLabels, type Filter, type View } from './filters'
import type { Desk } from './journey'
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

export function StageShortcuts({path,listing,config}:{path:string;listing:Desk['listing'];config:Desk['config']}) {
  const {filter}=listing
  const counts=new Map(listing.stages.map(row=>[row.pipeline+'/'+row.stage,row.count]))
  const pipelines=config.pipelines.filter(p=>!filter.pipeline || p.id===filter.pipeline)
  return pipelines.map(p=><nav key={p.id} className={s.stages} aria-label={p.name+' stages'}>
    {config.pipelines.length>1 && <h2><bdi>{p.name}</bdi></h2>}
    {p.stages.map(stage=>{
      const active=filter.stage===stage.id && (filter.pipeline===p.id || config.pipelines.length===1)
      return <Link key={stage.id} prefetch={false} scroll={false} aria-current={active ? 'true' : undefined}
        href={path+filterQuery({...filter,pipeline:config.pipelines.length>1 ? p.id : undefined,stage:active ? undefined : stage.id})}>
        <span><span aria-hidden className="chart-key" style={{background:stage.color}}/><bdi>{stage.name}</bdi></span>
        <strong>{count.format(counts.get(p.id+'/'+stage.id) ?? 0)}</strong>
      </Link>
    })}
  </nav>)
}
