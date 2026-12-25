import { SearchPalette } from '@/modules/search/search-palette'
import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { Submit } from '@/components/submit'
import { DetailSheet } from '@/modules/workspace/detail-sheet'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { z } from 'zod'
import { Brand } from '@/components/brand'
import { FormSelect } from '@/components/ui/filter-select'
import { Button, buttonVariants } from '@/components/ui/button'
import { authenticatedSession } from '@/lib/supabase'
import { notificationAreaLabels, notificationAreas } from '@/modules/notifications/contracts'
import { eventId, loadNotificationFeed, readFilters } from '@/modules/notifications/feed'
import { notificationEmailConfig, webPushConfig } from '@/modules/notifications/delivery-config'
import { PushDeviceSettings } from '@/modules/notifications/push-device-settings'
import { NotificationHistory } from '@/modules/notifications/notification-history'
import styles from '@/modules/notifications/notifications.module.css'

export const metadata={title:'Notifications'}
const ranges=['30','7','1'] as const

const optionalAreas=notificationAreas.filter(area=>area!=='permissions' && area!=='account')

async function updatePreferences(form:FormData) {
  'use server'
  const {db}=await authenticatedSession()
  const muted_areas=optionalAreas.filter(area=>form.has(area))
  const {error}=form.has('channels') ? await db.rpc('notification_channel_preferences',{
    muted_areas,email_choice:form.has('channel-email'),push_choice:form.has('channel-push'),
  }) : await db.rpc('notification_preferences',{muted_areas})
  revalidatePath('/notifications')
  redirect('/notifications?preferences='+(error?'failed':'saved'))
}

export default async function Notifications({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const [{db,user,approval},query]=await Promise.all([authenticatedSession(),searchParams])
  const filter=z.enum(readFilters).safeParse(query.state).data ?? 'all'
  const area=z.enum(notificationAreas).safeParse(query.type).data ?? null
  const range=z.enum(ranges).safeParse(query.range).data ?? '30'
  const before=eventId.safeParse(query.before).data
  const anchor=z.iso.datetime().safeParse(query.at).data ?? new Date().toISOString()
  const anchorTime=Date.parse(anchor)
  const emailConfigured=!!notificationEmailConfig()
  const pushKey=webPushConfig()?.publicKey ?? null
  const [{data:muted},{page},channels]=await Promise.all([
    db.rpc('notification_preferences',{muted_areas:null}).abortSignal(AbortSignal.timeout(4000)),
    loadNotificationFeed(db,{view:'history',before,filter,area,
      start:range==='30'?null:new Date(anchorTime-Number(range)*86_400_000).toISOString()}),
    approval==='approved' ? db.rpc('notification_channel_preferences',{
      muted_areas:null,email_choice:null,push_choice:null,
    }).abortSignal(AbortSignal.timeout(4000)).maybeSingle() : null,
  ])
  const delivery=channels?.data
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
      {approval==='approved' && <SearchPalette key={user}/>}
      {muted && <DetailSheet title="Notification preferences" label="Preferences" triggerSize="sm"
        description="Choose delivery channels and mute notification types across workspaces.">
        <form action={updatePreferences} className="grid gap-3">
          {delivery && <fieldset className="grid gap-2 border-b border-border pb-3">
            <legend className="font-medium">Optional delivery</legend>
            <input type="hidden" name="channels" value="enabled"/>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="channel-email" defaultChecked={delivery.email_enabled}
                disabled={!emailConfigured && !delivery.email_enabled}/>Email alerts
            </label>
            {!emailConfigured && <p className="text-sm text-muted-foreground">Email alerts are unavailable.</p>}
            <label className="flex items-center gap-2">
              <input type="checkbox" name="channel-push" defaultChecked={delivery.push_enabled}
                disabled={!pushKey && !delivery.push_enabled}/>Browser push
            </label>
            {pushKey ? <p className="text-sm text-muted-foreground">Save browser push, then enable it on each browser.</p>
              : <p className="text-sm text-muted-foreground">Browser push is unavailable.</p>}
          </fieldset>}
          <fieldset className="grid gap-2">
            <legend className="mb-1 font-medium">Muted types</legend>
            <p className="text-sm text-muted-foreground">Account and permission alerts stay on.</p>
            {optionalAreas.map(area=><label key={area} className="flex items-center gap-2">
            <input type="checkbox" name={area} defaultChecked={muted.includes(area)}/>{notificationAreaLabels[area]}
            </label>)}
          </fieldset>
          <Submit>Save preferences</Submit>
        </form>
        {delivery && <PushDeviceSettings key={user} viewer={user} publicKey={pushKey} enabled={delivery.push_enabled}/>}
      </DetailSheet>}
      <Link href="/" className={buttonVariants({variant:'ghost'})}><ArrowLeft aria-hidden="true"/>Back to portal</Link>
    </header>
    <div className={styles.historyHeading}>
      <h1>Notifications</h1>
      {query.preferences==='failed' && <p role="alert">Could not save preferences. Try again.</p>}
      {query.preferences==='saved' && <p role="status">Preferences saved.</p>}
      <p>Last 30 days · Cairo time</p>
      {(area || range!=='30' || filter!=='all' || before) && <Link className="quiet-link ms-auto" href="/notifications">Clear filters</Link>}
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
          <FormSelect label="Type" name="type" defaultValue={area ?? ''} options={[
            {value:'',label:'All types'},
            ...notificationAreas.map(type=>({value:type,label:notificationAreaLabels[type]})),
          ]}/>
          <FormSelect label="Date" name="range" defaultValue={range} options={[
            {value:'30',label:'Last 30 days'},{value:'7',label:'Last 7 days'},{value:'1',label:'Last 24 hours'},
          ]}/>
          <Button variant="outline" type="submit">Apply filters</Button>
        </form>
      </div>
      {page ? <NotificationHistory viewer={user} key={path(filter,before)} page={page} filter={filter} filtered={!!area || range!=='30' || !!before}/> :
        <p className={styles.feedback} role="alert">Notifications could not be loaded. <Link className="quiet-link" href={path(filter,before)}>Try again</Link></p>}
      {(before || page?.next) && <nav className={styles.historyPagination} aria-label="Notification pages">
        {before && <Link className={buttonVariants({variant:'outline'})} href={path()}>Newest notifications</Link>}
        {page?.next && <Link className={buttonVariants({variant:'outline'})} href={path(filter,page.next)}>Older notifications</Link>}
      </nav>}
    </section>
  </main>
}
