'use client'

import { Popover } from '@base-ui/react/popover'
import { ArrowUpRight, Bell, Check, CheckCheck, Settings2 } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { Button, buttonVariants } from '@/components/ui/button'
import { formatPortalTime } from '@/lib/portal-time'
import { notificationMessage, type NotificationPage } from './contracts'
import { createNotificationRefresh, inboxRefreshInterval } from './notification-refresh'
import styles from './notifications.module.css'

const endpoint = '/api/notifications'
const initial:NotificationPage = {unread:0,items:[],next:null}

async function getInbox(view:'count'|'inbox',signal:AbortSignal,before?:string) {
  const params = new URLSearchParams({view})
  if (before) params.set('before',before)
  const response = await fetch(endpoint+'?'+params,{signal,cache:'no-store'})
  if (!response.ok) throw new Error('Notification request failed')
  return response.json() as Promise<NotificationPage>
}

export function NotificationCenter({settingsHref}: {settingsHref?:string}) {
  const [open,setOpen] = useState(false)
  const [loaded,setLoaded] = useState(false)
  const [page,setPage] = useState(initial)
  const [failed,setFailed] = useState(false)
  const [saving,setSaving] = useState(false)
  const [loadingOlder,setLoadingOlder] = useState(false)
  const [retry,setRetry] = useState(0)
  const manualRetry = useRef(false)
  const [refresh] = useState(()=>createNotificationRefresh(getInbox))
  const olderRequest = useRef<AbortController|null>(null)
  const savingRef = useRef(false)
  const olderLoaded = useRef(false)

  useEffect(()=>{
    let disposed = false
    let timer:number
    const load = async (force = false) => {
      window.clearTimeout(timer)
      try {
        if (document.hidden || savingRef.current) return
        const includeItems = open && !olderLoaded.current && !olderRequest.current
        const result = await refresh.request(includeItems?'inbox':'count',force)
        if (disposed || savingRef.current) return
        if (!result) {
          if (open && refresh.msUntilRetry()) setFailed(true)
          return
        }
        const replaceItems = includeItems && !olderLoaded.current && !olderRequest.current
        setPage(current=>replaceItems?result:{...current,unread:result.unread})
        if (replaceItems) setLoaded(true)
        setFailed(false)
      } catch {
        if (!disposed && open) setFailed(true)
      } finally {
        if (!disposed) {
          window.clearTimeout(timer)
          timer = window.setTimeout(()=>void load(),Math.max(inboxRefreshInterval,refresh.msUntilRetry()))
        }
      }
    }
    const onVisibility = () => { if (!document.hidden) void load() }
    const force = manualRetry.current
    manualRetry.current = false
    void load(force)
    document.addEventListener('visibilitychange',onVisibility)
    return ()=>{
      disposed = true
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange',onVisibility)
    }
  },[open,refresh,retry])

  useEffect(()=>()=>{refresh.cancel();olderRequest.current?.abort()},[refresh])

  async function loadOlder() {
    if (!page.next || olderRequest.current || savingRef.current) return
    const controller = new AbortController()
    olderRequest.current = controller
    setLoadingOlder(true)
    setFailed(false)
    try {
      const result = await getInbox('inbox',controller.signal,page.next)
      if (controller.signal.aborted) return
      olderLoaded.current = true
      setPage(current=>({...result,items:[...current.items,...result.items.filter(item=>!current.items.some(other=>other.id===item.id))]}))
    } catch {
      if (!controller.signal.aborted) setFailed(true)
    } finally {
      olderRequest.current = null
      setLoadingOlder(false)
    }
  }

  async function markRead(target:string,all=false) {
    if (savingRef.current) return
    savingRef.current = true
    refresh.cancel()
    olderRequest.current?.abort()
    setSaving(true)
    setFailed(false)
    const params = new URLSearchParams({[all?'through':'id']:target})
    try {
      const response = await fetch(endpoint+'?'+params,{method:'POST',keepalive:true})
      if (!response.ok) throw new Error('Notification was not marked read')
      setPage(current=>({
        ...current,unread:all?0:Math.max(0,current.unread-1),
        items:current.items.map(item=>(all?BigInt(item.id)<=BigInt(target):item.id===target)?{...item,read:true}:item),
      }))
      if (all || page.unread===100) {
        manualRetry.current = true
        setRetry(value=>value+1)
      }
    } catch {
      setFailed(true)
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const count = page.unread===100?'99+':String(page.unread)
  return <Popover.Root open={open} onOpenChange={value=>{
    setOpen(value)
    if (!value) olderRequest.current?.abort()
    if (value) {
      olderLoaded.current = false
      setLoaded(false)
      setFailed(false)
      setPage(current=>({...initial,unread:current.unread}))
    }
  }}>
    <Popover.Trigger aria-label={'Notifications'+(page.unread?' · '+count+' unread':'')}
      render={<Button type="button" size="icon" variant="ghost" className={styles.trigger}/> }>
      <Bell aria-hidden="true"/>{page.unread>0 && <span className={styles.badge}>{count}</span>}
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner className="menu-positioner" side="bottom" align="end" positionMethod="fixed" sideOffset={8} collisionPadding={10}>
        <Popover.Popup className={'overlay-surface '+styles.popup}>
          <header className={styles.header}>
            <div><Popover.Title>Notifications</Popover.Title>{(loaded || page.unread>0) && <p>{page.unread?count+' unread':'All caught up'}</p>}</div>
            <div className={styles.headerActions}>
              {page.unread>0 && page.items[0] && <Button type="button" variant="ghost" size="sm" disabled={saving}
                onClick={()=>void markRead(page.items[0].id,true)}><CheckCheck aria-hidden="true"/>Mark all as read</Button>}
              {settingsHref && <Link href={settingsHref} onClick={()=>setOpen(false)}
                className={buttonVariants({variant:'ghost',size:'icon-sm'})} aria-label="Manage notification topics" title="Manage notification topics">
                <Settings2 aria-hidden="true"/>
              </Link>}
            </div>
          </header>
          {failed && <div className={styles.feedback} role="status">Notifications could not be updated.
            <Button type="button" size="sm" variant="outline" onClick={()=>{
              manualRetry.current = true
              setRetry(value=>value+1)
            }}>Retry</Button>
          </div>}
          {!loaded && !failed && <p className={styles.feedback} role="status">Loading notifications…</p>}
          {loaded && !page.items.length && !failed && <p className={styles.feedback}>You have no notifications yet.</p>}
          <ul className={styles.items} aria-label="Recent notifications">
            {page.items.map(item=>{
              const message = notificationMessage(item)
              const details = <><span className={styles.title}><bdi>{message.heading}</bdi></span>
                {message.detail && <span className={styles.detail}><bdi>{message.detail}</bdi></span>}
                <small>{item.workspaceName && <><bdi>{item.workspaceName}</bdi><span aria-hidden="true"> · </span></>}
                  <time dateTime={item.when}>{formatPortalTime(item.when)}</time></small>
                {!!item.topics?.length && <small>{item.topics.join(' · ')}</small>}</>
              return <li key={item.id} data-unread={!item.read || undefined}>
                <span className={styles.indicator} aria-hidden="true"/>
                {message.href ? <Link prefetch={false} className={styles.entry} href={message.href}
                  onClick={()=>{if (!item.read) void markRead(item.id);setOpen(false)}}>{details}<ArrowUpRight size={14} aria-hidden="true"/></Link>
                  : <div className={styles.entry}>{details}</div>}
                {!item.read && <Button type="button" variant="ghost" size="icon-sm" aria-label={'Mark as read · '+message.heading}
                  onClick={()=>void markRead(item.id)} disabled={saving}><Check aria-hidden="true"/></Button>}
              </li>
            })}
          </ul>
          {page.next && <footer className={styles.footer}><Button type="button" variant="outline" disabled={loadingOlder}
            onClick={()=>void loadOlder()}>{loadingOlder?'Loading…':'Load older notifications'}</Button></footer>}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>
}
