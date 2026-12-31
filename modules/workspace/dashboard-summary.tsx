import Link from 'next/link'
import { ArrowUpRight, type LucideIcon } from 'lucide-react'
import { Empty } from '@/components/fields'
import { clockText, daysLate, formatPortalDate } from '@/lib/portal-time'
import type { TaskState } from './contracts'
import { TaskStatus } from './task-status'
import styles from './command-center.module.css'

type Metric = { title:string; value:number; note:string; icon:LucideIcon; href:string }

export function DashboardTotals({metrics,label}:{metrics:Metric[];label:string}) {
  if (!metrics.length) return <Empty title="No totals are visible in this workspace"/>
  return <section className={styles.totals} aria-label={label}>
    {metrics.map(({title,value,note,icon:Icon,href})=>{
      const content=<>
        <span><Icon size={16} aria-hidden="true"/>{title}</span>
        <strong>{value.toLocaleString('en')}</strong>
        <small>{note}</small>
      </>
      return href.startsWith('#') ? <a href={href} key={title}>{content}</a>
        : <Link href={href} key={title} prefetch={false}>{content}</Link>
    })}
  </section>
}

type Attention = { overdue?:number; review?:number; signals?:number; href:string; reviewHref:string }

export async function AttentionLine({counts,period}:{counts:Promise<Attention|null>;period:string}) {
  const found=await counts
  if (!found) return null
  const items=[
    {total:found.overdue,label:found.overdue===1 ? 'task overdue' : 'tasks overdue',href:found.href,late:true},
    {total:found.review,label:'waiting for review',href:found.reviewHref,late:false},
    {total:found.signals,label:(found.signals===1 ? 'signal' : 'signals')+' to classify in '+period,href:'#dashboard-listening-analytics',late:false},
  ].filter(item=>item.total)
  return <p className={styles.attention}>
    {items.map(({total,label,href,late})=>{
      const content=<><strong>{total?.toLocaleString('en')}</strong> {label}</>
      return href.startsWith('#') ? <a key={label} href={href} data-late={late || undefined}>{content}</a>
        : <Link key={label} prefetch={false} href={href}>{content}</Link>
    })}
    {!items.length && <span>Nothing is overdue or waiting for review.</span>}
  </p>
}

type QueueTask = {
  id:string; title:string; due:string|null; time?:string|null; status:string; priority:string; project:string|null
  /** Null when nobody has the task. Missing where the list does not say who has it. */
  person?:string|null
}

export function DueTasks({tasks,today,href,mine,overdue}:{
  tasks:QueueTask[];overdue?:number;today:string;href:string;mine?:boolean
}) {
  const title=mine ? 'My next tasks' : 'Due next'
  const all=<Link className={styles.textLink} prefetch={false} href={href+(mine ? '?mine=1' : '')}>View all tasks <ArrowUpRight size={16} aria-hidden="true"/></Link>
  const list=!tasks.length ? <Empty title="No open tasks"/> :
      <ol>{tasks.map(task=>{
        const late=task.due && daysLate(task.due,today)
        return <li key={task.id}>
          <Link href={href+'?task='+task.id} prefetch={false}>
            <strong><bdi>{task.title}</bdi></strong>
            <span className={styles.dueMeta}>
              <span>{task.person===null && <>Unassigned{task.project && ', '}</>}{task.project && <bdi>{task.project}</bdi>}</span>
              <TaskStatus status={task.status as TaskState} variant="label"/>
              <span data-priority={task.priority}>{['urgent','high'].includes(task.priority) && (task.priority==='urgent' ? 'Urgent' : 'High priority')}</span>
            </span>
            {task.due ? <time dateTime={task.due} data-late={!!late || undefined}>
              {task.due===today ? 'Today' : formatPortalDate(task.due,true)}{task.time && ', '+clockText(task.time).replace(' ','\u00a0')}
              {late && <span>{late}</span>}
            </time> : <small>No due date</small>}
          </Link>
        </li>
      })}</ol>
  return <section className={styles.due} aria-label={title}>
    <header><h3>{title}{!!overdue && <small className="ms-2">{overdue} overdue</small>}</h3>{all}</header>
    {list}
  </section>
}
