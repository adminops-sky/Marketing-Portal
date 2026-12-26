'use client'

import { ArrowUpRight, Bell, CalendarClock, ClipboardCheck, Contact, Mail, MailOpen, UserCheck } from 'lucide-react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { formatPortalDate, formatPortalTime } from '@/lib/portal-time'
import { notificationMessage, type NotificationEvent } from './contracts'
import styles from './notifications.module.css'

export function NotificationItem({item,saving,onState,onOpen}:{
  item:NotificationEvent;saving:boolean;onState:(id:string,read:boolean)=>void;onOpen?:()=>void
}) {
  const message=notificationMessage(item)
  const Icon=item.area==='task' ? ClipboardCheck : item.area==='crm' ? Contact :
    item.area==='time' ? CalendarClock : item.area==='account' || item.area==='invitation' ? UserCheck : Bell
  const date=item.eventDay && ['assigned','meeting','followup','meeting_moved','followup_moved'].includes(item.action) ? formatPortalDate(item.eventDay) : null
  const toggle=(item.read?'Mark as unread':'Mark as read')
  const details=<>
    <span className={styles.title}><bdi>{message.heading}</bdi></span>
    {message.detail && <span className={styles.detail}><bdi>{message.detail}</bdi></span>}
    {date && <span className={styles.deadline}><CalendarClock size={13} aria-hidden="true"/>
      {item.area==='task'?'Due ':'Scheduled for '}{date}</span>}
    <small>{item.actor && !item.personal && <>by <bdi>{item.actor}</bdi><span aria-hidden="true"> · </span></>}{item.workspaceName && <><bdi>{item.workspaceName}</bdi><span aria-hidden="true"> · </span></>}
      <time dateTime={item.when}>{formatPortalTime(item.when)}</time></small>
    {!!item.topics?.length && <small>{item.topics.join(' · ')}</small>}
  </>
  return <li data-unread={!item.read || undefined}>
    <span className={styles.indicator} aria-hidden="true"><Icon size={17}/></span>
    {message.href ? <Link prefetch={false} className={styles.entry} href={message.href} onNavigate={()=>{
      if (!item.read) onState(item.id,true)
      onOpen?.()
    }}>{details}<ArrowUpRight size={14} aria-hidden="true"/></Link> : <div className={styles.entry}>{details}</div>}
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
