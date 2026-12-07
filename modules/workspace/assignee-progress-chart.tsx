'use client'

import Link from 'next/link'
import { ArrowUpRight, ChevronDown } from 'lucide-react'
import { useId, useMemo, useState } from 'react'
import { Tooltip } from '@base-ui/react/tooltip'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { StarRating } from '@/components/star-rating'
import { ProfileAvatar } from './profile-avatar-image'
import { TaskChartTooltip } from './task-chart-tooltip'
import { taskChartStatuses, taskStatusSeries, type TaskChartStatus } from './task-chart-statuses'
import styles from './task-review.module.css'

export type AssigneeProgressRow = {
  assignee: string | null
  name: string
  detail?: string
  photoUrl?: string
  profile?: string
  tasks?: string
  active: number
  in_review: number
  finished: number
  rating_points: number
  rated: number
  statuses:Partial<Record<TaskChartStatus,number>>
  titles:Partial<Record<TaskChartStatus,string[]>>
}

const stages = [
  {key:'active',label:'Active',color:'var(--task-chart-active)'},
  {key:'in_review',label:'In review',color:'var(--primary)'},
  {key:'finished',label:'Approved or completed',color:'var(--task-chart-finished)'},
  {key:'cancelled',...taskStatusSeries.cancelled},
] as const
const initialAssignees = 8
const count = new Intl.NumberFormat('en')

export function AssigneeProgressDetails({rows,person}: {rows:AssigneeProgressRow[];person?:string}) {
  const [open,setOpen] = useState(Boolean(person))
  return <details className={styles.breakdown} open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary><span>Progress by assignee <small>{count.format(rows.length)}</small></span><ChevronDown size={16} aria-hidden="true"/></summary>
    {open && <AssigneeProgressChart rows={rows} person={person}/>}
  </details>
}

function AssigneeProgressChart({rows,person}: {rows:AssigneeProgressRow[];person?:string}) {
  const [selected,setSelected] = useState(person??'')
  const [showAll,setShowAll] = useState(false)
  const ordered = useMemo(()=>rows.map(row=>{
    const cancelled = row.statuses.cancelled??0
    return {...row,cancelled,total:row.active+row.in_review+row.finished+cancelled}
  }).sort((a,b)=>b.total-a.total || a.name.localeCompare(b.name)),[rows])
  const max = ordered[0]?.total??0
  const current = ordered.find(row=>(row.assignee??'unassigned')===selected)
  const displayed = current ? [current] : ordered.slice(0,showAll?ordered.length:initialAssignees)
  const resultsId = useId()

  return <div className={styles.assigneeChart}>
    <div className={styles.assigneeChartHeader}>
      {!person && <FormSelect label="Assignee" value={selected} onValueChange={setSelected}
        options={[
          {value:'',label:'All assignees'},
          ...ordered.map(row=>({value:row.assignee??'unassigned',label:row.name,detail:row.detail})),
        ]}/>}
      <ul className={styles.assigneeLegend} aria-label="Task stages">
        {stages.map(({key,label,color})=><li key={key}>
          <span className="chart-key" style={{background:color}} aria-hidden="true"/>{label}
        </li>)}
      </ul>
    </div>
    <div className={styles.assigneeScale} aria-hidden="true">
      <span>Assignee</span>
      <div className={styles.assigneeValue}>
        <span>{max>0 && <><span>0</span><span>{count.format(max)}</span></>}</span>
        <span>Total</span>
      </div>
    </div>
    <ul id={resultsId} className={styles.assigneeResults} aria-label="Current assignments by team member">
      {displayed.map(row=><AssigneeRow key={row.assignee??'unassigned'} row={row} max={max} showTasks={!person}/>)}
    </ul>
    {!current && ordered.length>initialAssignees && <div className={styles.assigneeFooter}>
      <Button type="button" variant="outline" size="sm" onClick={()=>setShowAll(!showAll)} aria-expanded={showAll} aria-controls={resultsId}>
        {showAll ? 'Show fewer assignees' : 'Show all '+count.format(ordered.length)+' assignees'}
      </Button>
    </div>}
  </div>
}

function AssigneeRow({row,max,showTasks}:{
  row:AssigneeProgressRow & {cancelled:number;total:number}; max:number; showTasks:boolean
}) {
  const [expanded,setExpanded] = useState(false)
  const breakdownId = useId()
  const groups = taskChartStatuses.flatMap(status=>{
    const count = row.statuses[status]??0
    return count ? [{...taskStatusSeries[status],count,titles:row.titles[status]}] : []
  })
  return <li className={styles.assigneeRow}>
    <div className={styles.assigneeIdentity}>
      <div className={styles.member}>
        {row.assignee && <ProfileAvatar initial={row.name} photoUrl={row.photoUrl} size={28}/>}
        <div className={styles.assigneeName}>
          {row.profile ? <Link href={row.profile} className="quiet-link"><bdi>{row.name}</bdi><span className="sr-only"> profile</span></Link>
            : <strong><bdi>{row.name}</bdi></strong>}
          {row.detail && <small><bdi>{row.detail}</bdi></small>}
        </div>
      </div>
      <div className={styles.assigneeMeta}>
        {row.rated>0 && <StarRating rating={Math.round(row.rating_points/row.rated*10)/10}/>}
        {row.tasks && showTasks && <Link className="quiet-link" href={row.tasks}>
          View tasks<ArrowUpRight size={13} aria-hidden="true"/><span className="sr-only"> for {row.name}</span>
        </Link>}
      </div>
    </div>
    {row.total>0 ? <Tooltip.Root disabled={expanded}>
      <Tooltip.Trigger type="button" className={styles.assigneeValue+' '+styles.assigneeBarButton} aria-expanded={expanded} aria-controls={breakdownId}
        aria-label={'Task breakdown for '+row.name+', '+count.format(row.total)+' total, '+stages.map(stage=>row[stage.key]+' '+stage.label.toLowerCase()).join(', ')}
        onClick={()=>setExpanded(!expanded)}>
        <span className={styles.taskDistribution} aria-hidden="true">
          {stages.map(({key,color})=>row[key]>0 && <span key={key} style={{width:(row[key]/max*100)+'%',background:color}}/>)}
        </span>
        <strong>{count.format(row.total)}</strong>
        <ChevronDown size={14} aria-hidden="true"/>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner className="z-50" side="top" sideOffset={8}>
          <Tooltip.Popup><TaskChartTooltip heading={row.name} groups={groups}/></Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root> : <div className={styles.assigneeValue+' '+styles.assigneeNoTasks}><span>No tasks</span><strong aria-hidden="true">0</strong></div>}
    {row.total>0 && <ul id={breakdownId} className={styles.assigneeBreakdown} hidden={!expanded}>
      {expanded && groups.map(({label,color,count:total,titles})=><li key={label}>
        <div><span className="chart-key" style={{background:color}} aria-hidden="true"/><strong>{label}</strong> <span>{count.format(total)}</span></div>
        {!!titles?.length && <ul>{titles.map((title,index)=><li key={index}><bdi>{title}</bdi></li>)}</ul>}
        {total>(titles?.length??0) && <small>{titles?.length ? '+'+(total-titles.length)+' more' : 'No task titles available'}</small>}
      </li>)}
    </ul>}
  </li>
}
