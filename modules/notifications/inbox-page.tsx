import 'server-only'
import { SearchPalette } from '@/modules/search/search-palette'
import { ArrowLeft, Inbox, type LucideIcon } from 'lucide-react'
import { revalidatePath } from 'next/cache'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { Brand } from '@/components/brand'
import { Submit } from '@/components/submit'
import { buttonVariants } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { portalWallTime } from '@/lib/portal-time'
import { authenticatedSession } from '@/lib/supabase'
import { DetailSheet } from '@/modules/workspace/detail-sheet'
import { notificationAreaLabels, notificationAreas, notificationGroups } from './contracts'
import { eventId, loadNotificationFeed, readFilters } from './feed'
import { notificationEmailConfig, webPushConfig } from './delivery-config'
import { NotificationHistory } from './notification-history'
import { areaIcons, defaultIcon, groupIcons } from './notification-icons'
import { PushDeviceSettings } from './push-device-settings'
import styles from './notifications.module.css'

const ranges={'30':'30 days','7':'7 days','1':'24 hours'} as const
const optionalAreas=notificationAreas.filter(area=>area!=='permissions' && area!=='account')

async function updatePreferences(base:string,form:FormData) {
  'use server'
  const {db}=await authenticatedSession()
  const path=/^\/w\/[0-9a-f-]{36}\/notifications$/.test(base) ? base : '/notifications'
  const muted_areas=optionalAreas.filter(area=>form.has(area))
  const {error}=form.has('channels') ? await db.rpc('notification_channel_preferences',{
    muted_areas,email_choice:form.has('channel-email'),push_choice:form.has('channel-push'),
  }) : await db.rpc('notification_preferences',{muted_areas})
  revalidatePath(path)
  redirect(path+'?preferences='+(error?'failed':'saved'))
}

export type InboxQuery=Record<string,string|string[]|undefined>

/** The same inbox opens inside a workspace, with its sidebar, and on its own for people without one. */
export async function NotificationInbox({base,query,inWorkspace=false}:{base:string;query:InboxQuery;inWorkspace?:boolean}) {
  const {db,user,approval}=await authenticatedSession()
  const filter=z.enum(readFilters).safeParse(query.state).data ?? 'all'
  const group=z.enum(Object.keys(notificationGroups) as (keyof typeof notificationGroups)[]).safeParse(query.type).data
  const area=z.enum(notificationAreas).safeParse(query.type).data
  const type=group ?? area
  const range=z.enum(['30','7','1']).safeParse(query.range).data ?? '30'
  const before=eventId.safeParse(query.before).data
  const anchor=z.iso.datetime().safeParse(query.at).data ?? new Date().toISOString()
  const emailConfigured=!!notificationEmailConfig()
  const pushKey=webPushConfig()?.publicKey ?? null
  const [{data:muted},{page},channels]=await Promise.all([
    db.rpc('notification_preferences',{muted_areas:null}).abortSignal(AbortSignal.timeout(4000)),
    loadNotificationFeed(db,{view:'history',before,filter,areas:group ? notificationGroups[group].areas : area && [area],
      start:range==='30'?null:new Date(Date.parse(anchor)-Number(range)*86_400_000).toISOString()}),
    approval==='approved' ? db.rpc('notification_channel_preferences',{
      muted_areas:null,email_choice:null,push_choice:null,
    }).abortSignal(AbortSignal.timeout(4000)).maybeSingle() : null,
  ])
  const delivery=channels?.data
  function path(change:{state?:string;type?:string;range?:string;before?:string}) {
    const next={state:filter,type,range,...change}
    const params=new URLSearchParams()
    if (next.state!=='all') params.set('state',next.state)
    if (next.type) params.set('type',next.type)
    if (next.range!=='30') params.set('range',next.range)
    if (next.before) {
      params.set('before',next.before)
      params.set('at',anchor)
    }
    return base+(params.size?'?'+params:'')
  }
  const choice=(label:string,href:string,selected:boolean,Icon?:LucideIcon)=><Link key={label} href={href}
    aria-current={selected?'page':undefined}>{Icon && <Icon size={16} aria-hidden="true"/>}{label}</Link>
  const states=<nav className={styles.states} aria-label="Notification status">
    {readFilters.map(state=>choice(state==='all'?'All':state==='unread'?'Unread':'Read',path({state}),filter===state))}
  </nav>

  const preferences=muted && <DetailSheet title="Notification preferences" label="Preferences" triggerSize="sm"
    description="Choose delivery channels and mute notification types across workspaces.">
    <form action={updatePreferences.bind(null,base)} className="grid gap-3">
      {delivery && <fieldset className="grid gap-2 border-b border-border pb-3">
        <legend className="font-medium">Optional delivery</legend>
        <input type="hidden" name="channels" value="enabled"/>
        <label className="flex items-center gap-2">
          <Checkbox name="channel-email" defaultChecked={delivery.email_enabled}
            disabled={!emailConfigured && !delivery.email_enabled}/>Email alerts
        </label>
        {!emailConfigured && <p className="text-sm text-muted-foreground">Email alerts are unavailable.</p>}
        <label className="flex items-center gap-2">
          <Checkbox name="channel-push" defaultChecked={delivery.push_enabled}
            disabled={!pushKey && !delivery.push_enabled}/>Browser push
        </label>
        {pushKey ? <p className="text-sm text-muted-foreground">Save browser push, then enable it on each browser.</p>
          : <p className="text-sm text-muted-foreground">Browser push is unavailable.</p>}
        <p className="text-sm text-muted-foreground">Choose which lead reminders also use these channels in CRM, under Staff alerts.</p>
      </fieldset>}
      <fieldset className="grid gap-2">
        <legend className="mb-1 font-medium">Muted types</legend>
        <p className="text-sm text-muted-foreground">Account and permission alerts stay on.</p>
        {optionalAreas.map(option=><label key={option} className="flex items-center gap-2">
          <Checkbox name={option} defaultChecked={muted.includes(option)}/>{notificationAreaLabels[option]}
        </label>)}
      </fieldset>
      <Submit>Save preferences</Submit>
    </form>
    {delivery && <PushDeviceSettings key={user} viewer={user} publicKey={pushKey} enabled={delivery.push_enabled}/>}
  </DetailSheet>

  const filtered=!!type || range!=='30' || filter!=='all' || !!before
  const Frame=inWorkspace?'div':'main'
  return <Frame className={inWorkspace?styles.inboxFrame:styles.history}>
    {!inWorkspace && <header className={styles.historyHeader}>
      <Brand/>
      {approval==='approved' && <SearchPalette key={user}/>}
      <Link href="/" className={buttonVariants({variant:'ghost'})}><ArrowLeft aria-hidden="true"/>Back to portal</Link>
    </header>}
    <div className={styles.historyHeading}>
      <h1>Notifications</h1>
      <p>Updates from the last 30 days, in Cairo time.</p>
      <div className="flex items-center gap-2 sm:ms-auto">
        {filtered && <Link className="quiet-link" href={base}>Clear filters</Link>}
        {preferences}
      </div>
      {query.preferences==='failed' && <p role="alert">Could not save preferences. Try again.</p>}
      {query.preferences==='saved' && <p role="status">Preferences saved.</p>}
    </div>
    <section className={'panel '+styles.inbox} aria-label="Notification history">
      <div className={styles.rail}>
        <nav aria-label="Notification type">
          {choice('Everything',path({type:undefined}),!type,Inbox)}
          {Object.entries(notificationGroups).map(([key,{label}])=>choice(label,path({type:key}),group===key,groupIcons[key as keyof typeof groupIcons]))}
          {area && choice(notificationAreaLabels[area],path({}),true,areaIcons[area] ?? defaultIcon)}
        </nav>
        <nav aria-label="Date range">
          {Object.entries(ranges).map(([key,label])=>choice(label,path({range:key}),range===key))}
        </nav>
      </div>
      <div className={styles.reading}>
        {page ? <NotificationHistory viewer={user} key={path({before})} page={page} filter={filter} states={states}
          today={portalWallTime(new Date()).day} workspace={inWorkspace ? base.split('/')[2] : undefined}
          filtered={!!type || range!=='30' || !!before}/> : <>
          <div className={styles.historyStatus}>{states}</div>
          <p className={styles.feedback} role="alert">Notifications could not be loaded. <Link className="quiet-link" href={path({before})}>Try again</Link></p>
        </>}
        {(before || page?.next) && <nav className={styles.historyPagination} aria-label="Notification pages">
          {before && <Link className={buttonVariants({variant:'outline'})} href={path({})}>Newest notifications</Link>}
          {page?.next && <Link className={buttonVariants({variant:'outline'})} href={path({before:page.next})}>Older notifications</Link>}
        </nav>}
      </div>
    </section>
  </Frame>
}
