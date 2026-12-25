'use client'

import { CheckCheck } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { Fragment, useEffect, useRef, useState, useTransition } from 'react'
import { formatPortalDate, portalWallTime } from '@/lib/portal-time'
import { Button } from '@/components/ui/button'
import type { NotificationPage } from './contracts'
import { NotificationItem, notificationStateEvent, saveNotificationState } from './notification-item'
import { useNotificationRealtime } from './notification-realtime'
import { inboxRefreshInterval } from './notification-refresh'
import styles from './notifications.module.css'

export function NotificationHistory({viewer,page,filter,filtered}:{viewer:string;page:NotificationPage;filtered:boolean;filter:'all'|'read'|'unread'}) {
  const [optimistic,setOptimistic]=useState<{source:NotificationPage;page:NotificationPage}>()
  const [saving,setSaving]=useState(false)
  const [failed,setFailed]=useState(false)
  const savingRef=useRef(false)
  const [refreshing,startTransition]=useTransition()
  const router=useRouter()
  const current=optimistic?.source===page?optimistic.page:page

  useNotificationRealtime(viewer,()=>{
    if (!document.hidden && !savingRef.current) startTransition(()=>router.refresh())
  })

  useEffect(()=>{
    const refresh=()=>{if (!document.hidden && !savingRef.current) startTransition(()=>router.refresh())}
    const channel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel(notificationStateEvent):null
    channel?.addEventListener('message',refresh)
    const timer=window.setInterval(refresh,inboxRefreshInterval)
    document.addEventListener('visibilitychange',refresh)
    return ()=>{
      channel?.close()
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange',refresh)
    }
  },[router])

  async function save(id:string,read:boolean,all=false) {
    if (savingRef.current || refreshing) return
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
  const busy=saving || refreshing
  return <>
    <div className={styles.historyStatus}>
      <span aria-live="polite">{current.unread===0?'All caught up':current.unread+' unread'}</span>
      {latest && !!current.unread && <Button type="button" size="sm" variant="ghost" disabled={busy}
        onClick={()=>void save(latest,true,true)}><CheckCheck aria-hidden="true"/>Mark all as read</Button>}
    </div>
    {failed && <p className={styles.feedback} role="alert">The notification could not be updated. Try again.</p>}
    {current.items.length ? <ul className={styles.items} aria-label="Notifications" tabIndex={0}>
      {current.items.map((item,index)=>{
        const day=portalWallTime(item.when).day
        return <Fragment key={item.id}>
          {(!index || day!==portalWallTime(current.items[index-1].when).day) &&
            <li className={styles.day}><time dateTime={day}>{formatPortalDate(day)}</time></li>}
          <NotificationItem item={item} saving={busy} onState={(id,read)=>void save(id,read)}/>
        </Fragment>
      })}
    </ul> : <p className={styles.feedback}>{!filtered && filter==='all'?'No notifications in the last 30 days.':filter==='unread'?'No unread notifications match these filters.':'No notifications match these filters.'}</p>}
  </>
}
