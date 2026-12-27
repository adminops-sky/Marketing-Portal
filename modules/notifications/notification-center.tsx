'use client'

import { Popover } from '@base-ui/react/popover'
import { Bell, CheckCheck, Settings2 } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { reminderCount } from '@/modules/crm/actions'
import { Button, buttonVariants } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { TimeLimitError, withTimeLimit } from '@/lib/time-limit'
import type { NotificationPage } from './contracts'
import { NotificationItem, notificationEndpoint, notificationStateEvent, saveNotificationState } from './notification-item'
import { createNotificationAnnouncement, createNotificationRefresh, createPollPace, inboxRefreshInterval } from './notification-refresh'
import { useNotificationRealtime } from './notification-realtime'
import styles from './notifications.module.css'

const initial:NotificationPage = {unread:0,latestUnread:null,items:[],next:null}

async function getInbox(view:'count'|'inbox') {
  const response=await fetch(notificationEndpoint+'?view='+(view==='inbox'?'bell':'count'),{cache:'no-store'})
  if (response.status===204 || response.status===401) return null
  if (!response.ok) throw new Error('Notification request failed')
  return response.json() as Promise<NotificationPage>
}

export function NotificationCenter({viewerId,settingsHref,crmWorkspace,inboxHref='/notifications'}: {viewerId:string;inboxHref?:string;crmWorkspace?:string;settingsHref?:string}) {
  const [open,setOpen]=useState(false)
  const [reminders,setReminders]=useState<number|null>(null)
  const [loaded,setLoaded]=useState(false)
  const [page,setPage]=useState(initial)
  const [announced, setAnnounced] = useState<string|null>(null)
  const [observeAnnouncement] = useState(createNotificationAnnouncement)
  const [failed,setFailed]=useState('')
  const [sessionEnded,setSessionEnded]=useState(false)
  const [saving,setSaving]=useState(false)
  const [retry,setRetry]=useState(0)
  const [refresh]=useState(()=>createNotificationRefresh(view=>withTimeLimit(15000,getInbox(view))))
  const [due]=useState(createPollPace)
  const savingRef=useRef(false)
  const connected=useNotificationRealtime(sessionEnded ? null : viewerId,()=>window.dispatchEvent(new Event(notificationStateEvent)))

  useEffect(()=>{
    if (sessionEnded) return
    let disposed=false
    let stopped=false
    let timer:number
    const poll=()=>{
      timer=window.setTimeout(()=>{ if (due(connected.current)) void load(); else poll() },Math.max(inboxRefreshInterval,refresh.msUntilRetry()))
    }
    const load=async (force=false, afterActive=false)=>{
      window.clearTimeout(timer)
      try {
        if (document.hidden || savingRef.current) return
        const result=await refresh.request(open?'inbox':'count',force,afterActive)
        if (disposed || savingRef.current || result===undefined) return
        if (result===null) {
          stopped=true
          setPage(initial)
          setSessionEnded(true)
          return
        }
        setPage(current=>open?result:{...current,unread:result.unread,latestUnread:result.latestUnread})
        if (open) setLoaded(true)
        const latest = result.latestUnread
        if (observeAnnouncement(latest) && latest && !open) {
          const key = 'portal-notification-announced:v1:' + viewerId
          const claim = () => {
            try {
              const previous = localStorage.getItem(key)
              if (previous && BigInt(previous) >= BigInt(latest)) return false
              localStorage.setItem(key,latest)
            } catch { /* The in-memory watermark still prevents repeats in this tab. */ }
            return true
          }
          const claimed = navigator.locks ? await navigator.locks.request(key,claim) : claim()
          if (!disposed && claimed) setAnnounced(latest)
        }
        if (!disposed) setFailed('')
      } catch (error) {
        if (!disposed) setFailed(error instanceof TimeLimitError ? 'Notifications took too long to load.' : 'Notifications could not be updated.')
      } finally {
        if (!disposed && !stopped && !document.hidden) {
          window.clearTimeout(timer)
          poll()
        }
      }
    }
    const onVisibility=()=>{
      if (document.hidden) window.clearTimeout(timer)
      else void load()
    }
    const onChange=()=>{if (!savingRef.current) void load(true,true)}
    const channel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel(notificationStateEvent):null
    channel?.addEventListener('message',onChange)
    window.addEventListener(notificationStateEvent,onChange)
    const onPush=(event:MessageEvent)=>{
      if (event.data!==notificationStateEvent || document.hidden) return
      onChange()
      event.ports[0]?.postMessage(true)
    }
    navigator.serviceWorker?.addEventListener('message',onPush)
    document.addEventListener('visibilitychange',onVisibility)
    void load(open)
    return ()=>{
      disposed=true
      window.clearTimeout(timer)
      channel?.close()
      window.removeEventListener(notificationStateEvent,onChange)
      navigator.serviceWorker?.removeEventListener('message',onPush)
      document.removeEventListener('visibilitychange',onVisibility)
    }
  },[connected,due,observeAnnouncement,open,refresh,retry,sessionEnded,viewerId])

  // The effect's disposed flag ignores late responses. Strict Mode can reuse
  // the in-flight read on remount without aborting fetch during cleanup.
  useEffect(() => {
    if (!announced) return
    const timer = window.setTimeout(() => setAnnounced(null),5000)
    return () => window.clearTimeout(timer)
  },[announced])

  async function mark(id:string,read:boolean,all=false) {
    if (savingRef.current) return
    savingRef.current=true
    refresh.cancel()
    setSaving(true)
    setFailed('')
    setPage(current=>({...current,unread:all?0:Math.max(0,current.unread+(read?-1:1)),
      items:current.items.map(item=>all || item.id===id ? {...item,read} : item)}))
    try {
      await saveNotificationState(id,read,all)
      setRetry(value=>value+1)
    } catch {
      setPage(page)
      setFailed('Notifications could not be updated.')
    } finally {
      savingRef.current=false
      setSaving(false)
    }
  }

  const count=page.unread>99?'99+':String(page.unread)
  return <>
    <div role="status" aria-live="polite" className={announced && !open ? styles.toast : 'sr-only'}>
      {announced && !open && <><span>New notification</span> <Link className="quiet-link" href={inboxHref}>Open inbox</Link></>}
    </div>
    <Popover.Root open={open} onOpenChange={value=>{
    setOpen(value)
    if (value) {
      setLoaded(false)
      setFailed('')
      setReminders(null)
      if (crmWorkspace) void reminderCount(crmWorkspace).then(setReminders).catch(()=>setReminders(null))
    }
  }}>
    <Popover.Trigger aria-label={page.unread>99?`Notifications, 99+ shown, ${page.unread} unread`:page.unread?`Notifications, ${page.unread} unread`:'Notifications'}
      render={<Button type="button" size="icon" variant="ghost" className={styles.trigger}/>}>
      <Bell aria-hidden="true"/>{page.unread>0 && <span className={styles.badge} aria-hidden="true">{count}</span>}
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner className="menu-positioner" side="bottom" align="end" positionMethod="fixed" sideOffset={8} collisionPadding={10}>
        <Popover.Popup className={'overlay-surface '+styles.popup}>
          <header className={styles.header}>
            <div><Popover.Title>Notifications</Popover.Title>
              {(loaded || page.unread>0) && <p aria-live="polite">{page.unread?page.unread+' unread':'All caught up'}</p>}</div>
            <div className={styles.headerActions}>
              {!!page.latestUnread && page.unread>0 && <Button type="button" variant="ghost" size="sm" disabled={saving}
                onClick={()=>void mark(page.latestUnread!,true,true)}><CheckCheck aria-hidden="true"/>Mark all as read</Button>}
              {settingsHref && <Link href={settingsHref} onClick={()=>setOpen(false)}
                className={buttonVariants({variant:'ghost',size:'icon-sm'})} aria-label="Manage notification topics" title="Manage notification topics">
                <Settings2 aria-hidden="true"/>
              </Link>}
            </div>
          </header>
          {failed && <div className={styles.feedback} role="status">{failed}
            <Button type="button" size="sm" variant="outline" onClick={()=>setRetry(value=>value+1)}>Retry</Button>
          </div>}
          {sessionEnded && <p className={styles.feedback}>Your session ended. <Link className="quiet-link" href="/login">Sign in</Link></p>}
          {!loaded && !failed && !sessionEnded && <p className={styles.feedback} role="status">Loading notifications…</p>}
          {loaded && !page.items.length && !failed && !sessionEnded && <p className={styles.feedback}>No notifications in the last 30 days.</p>}
          {loaded && page.items.length>0 && <ScrollArea className={styles.items}
            viewport={{render:<ul/>,role:'list','aria-label':'Latest notifications',tabIndex:0}}>
            {page.items.map(item=><NotificationItem key={item.id} item={item} saving={saving}
              onState={(id,read)=>void mark(id,read)} onOpen={()=>setOpen(false)}/>)}
          </ScrollArea>}
          <footer className={styles.footer+' flex flex-wrap justify-between gap-2'}>
            {crmWorkspace && !sessionEnded && <Link href={'/w/'+crmWorkspace+'/crm/alerts'} onClick={()=>setOpen(false)} className="quiet-link">
              CRM reminders{reminders!==null && ' · '+reminders}
            </Link>}
            <Link href={inboxHref} onClick={()=>setOpen(false)} className="quiet-link">
            View all notifications
          </Link></footer>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
    </Popover.Root>
  </>
}
