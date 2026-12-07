import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { z } from 'zod'
import { Brand } from '@/components/brand'
import { Field } from '@/components/fields'
import { Button, buttonVariants } from '@/components/ui/button'
import { authenticatedSession } from '@/lib/supabase'
import { notificationAreaLabels, notificationAreas } from '@/modules/notifications/contracts'
import { eventId, loadNotificationFeed, readFilters } from '@/modules/notifications/feed'
import { NotificationHistory } from '@/modules/notifications/notification-history'
import styles from '@/modules/notifications/notifications.module.css'

export const metadata={title:'Notifications'}
const ranges=['30','7','1'] as const

export default async function Notifications({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const [{db},query]=await Promise.all([authenticatedSession(),searchParams])
  const filter=z.enum(readFilters).safeParse(query.state).data ?? 'all'
  const area=z.enum(notificationAreas).safeParse(query.type).data ?? null
  const range=z.enum(ranges).safeParse(query.range).data ?? '30'
  const before=eventId.safeParse(query.before).data
  const anchor=z.iso.datetime().safeParse(query.at).data ?? new Date().toISOString()
  const anchorTime=Date.parse(anchor)
  const {page}=await loadNotificationFeed(db,{view:'history',before,filter,area,
    start:range==='30'?null:new Date(anchorTime-Number(range)*86_400_000).toISOString()})
  function path(state=filter,cursor?:string) {
    const params=new URLSearchParams({state,range})
    if (area) params.set('type',area)
    if (cursor) {
      params.set('before',cursor)
      params.set('at',anchor)
    }
    return '/notifications?'+params
  }

  return <main className={styles.history}>
    <header className={styles.historyHeader}>
      <Brand/>
      <Link href="/" className={buttonVariants({variant:'ghost'})}><ArrowLeft aria-hidden="true"/>Back to portal</Link>
    </header>
    <div className={styles.historyHeading}>
      <h1>Notifications</h1>
      <p>Notifications are kept for 30 days after they’re created.</p>
    </div>
    <section className="panel" aria-label="Notification history">
      <div className={styles.historyTools}>
        <nav className={styles.historyTabs} aria-label="Notification status">
          {readFilters.map(state=><Link key={state} href={path(state)}
            aria-current={filter===state?'page':undefined}
            className={buttonVariants({variant:filter===state?'secondary':'ghost',size:'sm'})}>
            {state==='all'?'All':state==='unread'?'Unread':'Read'}
          </Link>)}
        </nav>
        <form action="/notifications" method="get" className={styles.historyFilters}>
          <input type="hidden" name="state" value={filter}/>
          <Field label="Type"><select name="type" defaultValue={area ?? ''} key={area ?? ''}>
            <option value="">All types</option>
            {notificationAreas.map(type=><option key={type} value={type}>{notificationAreaLabels[type]}</option>)}
          </select></Field>
          <Field label="Date"><select name="range" defaultValue={range} key={range}>
            <option value="30">Last 30 days</option>
            <option value="7">Last 7 days</option>
            <option value="1">Last 24 hours</option>
          </select></Field>
          <Button variant="outline" type="submit">Apply filters</Button>
        </form>
      </div>
      {page ? <NotificationHistory key={path(filter,before)} page={page} filter={filter}/> :
        <p className={styles.feedback} role="alert">Notifications could not be loaded. <Link className="quiet-link" href={path(filter,before)}>Try again</Link></p>}
      {(before || page?.next) && <nav className={styles.historyPagination} aria-label="Notification pages">
        {before && <Link className={buttonVariants({variant:'outline'})} href={path()}>Newest notifications</Link>}
        {page?.next && <Link className={buttonVariants({variant:'outline'})} href={path(filter,page.next)}>Older notifications</Link>}
      </nav>}
    </section>
  </main>
}
