'use client'

import { CheckCheck } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { Fragment, useEffect, useEffectEvent, useRef, useState, useTransition, type ReactNode } from 'react'
import { formatPortalDate, portalWallTime } from '@/lib/portal-time'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { ScrollArea } from '@/components/ui/scroll-area'
import { refreshPage } from '@/modules/workspace/page-refresh'
import type { NotificationPage } from './contracts'
import { NotificationItem, notificationStateEvent, saveNotificationState } from './notification-item'
import { useNotificationRealtime } from './notification-realtime'
import { createPollPace, inboxRefreshInterval } from './notification-refresh'
import styles from './notifications.module.css'

export function NotificationHistory({viewer,page,filter,filtered,workspace,today,states}:{
  viewer:string;workspace?:string;today:string;states:ReactNode;page:NotificationPage;filtered:boolean;filter:'all'|'read'|'unread'}) {
  const [optimistic,setOptimistic]=useState<{source:NotificationPage;page:NotificationPage}>()
  const [saving,setSaving]=useState(false)
  const [failed,setFailed]=useState(false)
  const savingRef=useRef(false)
  const [,startTransition]=useTransition()
  const router=useRouter()
  const current=optimistic?.source===page?optimistic.page:page

  const missed=useRef(false)
  function reload(gap=0) {
    if (savingRef.current) return
    missed.current=document.hidden
    if (!missed.current) startTransition(()=>refreshPage(router,gap))
  }
  const connected=useNotificationRealtime(viewer,reload)
  const onChange=useEffectEvent(()=>reload())
  // The portal refreshes a tab that was away for long. This covers a short absence in which something arrived.
  const onReturn=useEffectEvent(()=>{ if (!document.hidden && missed.current) reload(1000) })

  useEffect(()=>{
    const refresh=()=>onChange(), back=()=>onReturn(), due=createPollPace()
    const channel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel(notificationStateEvent):null
    channel?.addEventListener('message',refresh)
    const timer=window.setInterval(()=>{ if (due(connected.current)) refresh() },inboxRefreshInterval)
    document.addEventListener('visibilitychange',back)
    return ()=>{
      channel?.close()
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange',back)
    }
  },[connected])

  async function save(id:string,read:boolean,all=false) {
    if (savingRef.current) return
    savingRef.current=true
    setSaving(true)
    setFailed(false)
    const items=current.items
      .map(item=>(all?BigInt(item.id)<=BigInt(id):item.id===id)?{...item,read}:item)
      .filter(item=>filter==='all' || item.read===(filter==='read'))
    setOptimistic({source:page,page:{...current,items,unread:all?0:Math.max(0,current.unread+(read?-1:1))}})
    try {
      await saveNotificationState(id,read,all)
      startTransition(()=>router.refresh())
    } catch {
      setOptimistic(undefined)
      setFailed(true)
    } finally {
      savingRef.current=false
      setSaving(false)
    }
  }

  const latest=current.latestUnread
  const yesterday=new Date(Date.parse(today)-86_400_000).toISOString().slice(0,10)
  return <>
    <div className={styles.historyStatus}>
      {states}
      <span aria-live="polite">{current.unread===0?'All caught up':current.unread+' unread'}</span>
      {latest && !!current.unread && <Button type="button" size="sm" variant="ghost" disabled={saving}
        onClick={()=>void save(latest,true,true)}><CheckCheck aria-hidden="true"/>{filtered?'Mark everything as read':'Mark all as read'}</Button>}
    </div>
    {failed && <p className={styles.feedback} role="alert">The notification could not be updated. Try again.</p>}
    {current.items.length ? <ScrollArea className={styles.items}
      viewport={{render:<ul/>,role:'list','aria-label':'Notifications',tabIndex:0}}>
      {current.items.map((item,index)=>{
        const day=portalWallTime(item.when).day
        return <Fragment key={item.id}>
          {(!index || day!==portalWallTime(current.items[index-1].when).day) &&
            <li className={styles.day}><time dateTime={day}>{day===today ? 'Today' : day===yesterday ? 'Yesterday' : formatPortalDate(day)}</time></li>}
          <NotificationItem grouped workspace={workspace} item={item} saving={saving} onState={(id,read)=>void save(id,read)}/>
        </Fragment>
      })}
    </ScrollArea> : <Empty><EmptyHeader>
      <EmptyTitle>{!filtered && filter==='all' ? 'No notifications in the last 30 days.' : filter==='unread' ? 'No unread notifications match these filters.' : 'No notifications match these filters.'}</EmptyTitle>
      <EmptyDescription>{!filtered && filter==='all' ? 'Task, lead and access updates will appear here.' : 'Choose another type, status or date range.'}</EmptyDescription>
    </EmptyHeader></Empty>}
  </>
}
