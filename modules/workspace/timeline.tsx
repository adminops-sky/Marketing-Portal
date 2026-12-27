import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { dayText } from '@/lib/portal-time'
import styles from './timeline.module.css'

export type TimelineItem={id:string;at:string;icon:LucideIcon;title:ReactNode;by?:ReactNode;children?:ReactNode}

/** What happened to a record, newest first and grouped by day. */
export function Timeline({items,zone='Africa/Cairo',empty}:{items:TimelineItem[];zone?:string;empty:ReactNode}) {
  if (!items.length) return <p className={styles.empty}>{empty}</p>
  const weekday=new Intl.DateTimeFormat('en-GB',{weekday:'short',timeZone:zone})
  const clock=new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:zone})
  const days=new Map<string,TimelineItem[]>()
  for (const item of items) {
    const day=weekday.format(new Date(item.at))+', '+dayText(item.at,zone)
    days.set(day,[...days.get(day) ?? [],item])
  }
  return <ol className={styles.days}>{[...days].map(([day,entries])=><li key={day}>
    <h3>{day}</h3>
    <ol>{entries.map(({id,at,icon:Icon,title,by,children})=><li key={id} className={styles.entry}>
      <Icon size={15} aria-hidden/>
      <div>
        <p className={styles.title}><strong>{title}</strong><time dateTime={at}>{clock.format(new Date(at))}</time></p>
        {children}
        {by && <small><bdi>{by}</bdi></small>}
      </div>
    </li>)}</ol>
  </li>)}</ol>
}
