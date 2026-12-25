import Link from 'next/link'
import { ArrowUpRight, type LucideIcon } from 'lucide-react'
import { formatPortalDate } from '@/lib/portal-time'
import { taskStates, type TaskState } from './contracts'
import styles from './command-center.module.css'

type Metric = { title:string; value:number; note:string; icon:LucideIcon; href:string }

export function DashboardTotals({metrics,label}:{metrics:Metric[];label:string}) {
  if (!metrics.length) return <p className="p-4">No totals are visible in this workspace.</p>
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

type QueueTask = {
  id:string; title:string; due:string|null; status:string; priority:string; project:string|null
}

export function DueTasks({tasks,today,href,title}:{
  tasks:QueueTask[];today:string;href:string;title:string
}) {
  const all=<Link prefetch={false} href={href}>View all tasks <ArrowUpRight size={16} aria-hidden="true"/></Link>
  const list=!tasks.length ? <p>No open assignments match this date range.</p> :
      <ol>{tasks.map(task=>{
        const late=task.due && task.due<today
        return <li key={task.id}>
          <Link href={href+'?task='+task.id} prefetch={false}>
            <div>
              <strong><bdi>{task.title}</bdi></strong>
              <small>{taskStates[task.status as TaskState] ?? task.status}
                {task.project && <> · <bdi>{task.project}</bdi></>}
                {['urgent','high'].includes(task.priority) && <> · {task.priority} priority</>}
              </small>
            </div>
            {task.due ? <time dateTime={task.due} data-late={late || undefined}>
              {task.due===today ? 'Today' : formatPortalDate(task.due,true)}
              {late && <span>Overdue</span>}
            </time> : <small>No due date</small>}
          </Link>
        </li>
      })}</ol>
  const overdue=tasks.filter(task=>task.due && task.due<today).length
  return <section className={styles.due} aria-label={title}>
    <header><h3>{title}{overdue>0 && <small className="ms-2">{overdue} overdue</small>}</h3>{all}</header>
    {list}
  </section>
}
