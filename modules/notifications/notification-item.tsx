'use client'

import { CalendarClock, Mail, MailOpen } from 'lucide-react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { formatPortalDate, formatPortalTime } from '@/lib/portal-time'
import { notificationMessage, type NotificationEvent } from './contracts'
import { areaIcons, defaultIcon } from './notification-icons'
import styles from './notifications.module.css'

/** `workspace` is the one already open: its name and the day stay out of each row in the grouped inbox. */
export function NotificationItem({item,saving,workspace,grouped=false,onState,onOpen}:{
  workspace?:string;grouped?:boolean;item:NotificationEvent;saving:boolean;onState:(id:string,read:boolean)=>void;onOpen?:()=>void
}) {
  const message=notificationMessage(item)
  const Icon=areaIcons[item.area] ?? defaultIcon
  const time=formatPortalTime(item.when)
  const date=item.eventDay && ['assigned','meeting','followup','meeting_moved','followup_moved'].includes(item.action) ? formatPortalDate(item.eventDay) : null
  const toggle=(item.read?'Mark as unread':'Mark as read')
  const details=<>
    <span className={styles.title}><bdi>{message.heading}</bdi></span>
    {message.detail && <span className={styles.detail}><bdi>{message.detail}</bdi></span>}
    {message.lines.map(({client,text},index)=><span key={index}>{client && <><bdi>{client}</bdi>: </>}{text}</span>)}
    {date && <span className={styles.deadline}><CalendarClock size={13} aria-hidden="true"/>
      {item.area==='task'?'Due ':'Scheduled for '}{date}</span>}
    <small className={styles.meta}>
      {item.actor && !item.personal && <span>by <bdi>{item.actor}</bdi></span>}
      {item.workspaceName && item.workspace!==workspace && <bdi>{item.workspaceName}</bdi>}
      {!!item.topics?.length && <span>{item.topics.join(', ')}</span>}
      {!grouped && <time dateTime={item.when}>{time}</time>}
    </small>
  </>
  return <li data-unread={!item.read || undefined}>
    <span className={styles.indicator} aria-hidden="true"><Icon size={17}/></span>
    {message.href ? <Link prefetch={false} className={styles.entry} href={message.href} onNavigate={()=>{
      if (!item.read) onState(item.id,true)
      onOpen?.()
    }}>{details}</Link> : <div className={styles.entry}>{details}</div>}
    {grouped && <time className={styles.when} dateTime={item.when} title={time}>{time.split(', ').at(-1)}</time>}
    <Button type="button" variant="ghost" size="icon-sm" disabled={saving}
      title={toggle} aria-label={toggle+' '+message.heading+(message.detail?' · '+message.detail:'')} onClick={()=>onState(item.id,!item.read)}>
      {item.read?<Mail aria-hidden="true"/>:<MailOpen aria-hidden="true"/>}
    </Button>
  </li>
}

export const notificationStateEvent='portal-notifications-changed'
export const notificationEndpoint='/api/notifications'

export async function saveNotificationState(id:string,read:boolean,all=false) {
  const params=new URLSearchParams({[all?'through':'id']:id,state:read?'read':'unread'})
  const response=await fetch(notificationEndpoint+'?'+params,{method:'POST',keepalive:true})
  if (!response.ok) throw new Error('Notification state could not be saved')
  window.dispatchEvent(new Event(notificationStateEvent))
  if (typeof BroadcastChannel!=='undefined') {
    const channel=new BroadcastChannel(notificationStateEvent)
    channel.postMessage('changed')
    channel.close()
  }
}
