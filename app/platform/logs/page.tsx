import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, ArrowRight, ShieldCheck } from 'lucide-react'
import { Brand } from '@/components/brand'
import { Field } from '@/components/fields'
import { Button, buttonVariants } from '@/components/ui/button'
import { FilterSelect } from '@/components/ui/filter-select'
import { formatPortalTime } from '@/lib/portal-time'
import { authenticated } from '@/lib/supabase'
import { platformNavigationRole } from '@/modules/workspace/session'
import styles from '../platform.module.css'

export const metadata = { title: 'User logs' }

const pageSize = 30
const categories = [
  { value:'all', label:'All events' },
  { value:'sign-in', label:'Sign-ins' },
  { value:'account', label:'Account changes' },
  { value:'staff', label:'Staff changes' },
]
const eventLabels: Record<string,string> = {
  signed_in:'Signed in',
  account_created:'Account created',
  account_updated:'Account details updated',
  account_deleted:'Account deleted',
  account_approved:'Account approved',
  staff_added:'Workspace access granted',
  staff_removed:'Workspace access removed',
  staff_access_changed:'Workspace permissions changed',
  staff_details_changed:'Staff details updated',
  staff_reporting_changed:'Reporting or target hours changed',
}

export default async function PlatformLogsPage({ searchParams }: {
  searchParams: Promise<{ category?: string | string[]; q?: string | string[]; before?: string | string[] }>
}) {
  const [{ db }, query, role] = await Promise.all([authenticated(), searchParams, platformNavigationRole()])
  if (!role) notFound()
  const superAdmin = role === 'super-admin'
  const category = categories.find(option => option.value === query.category)?.value ?? 'all'
  const email = typeof query.q === 'string' ? query.q.trim().slice(0,254) : ''
  const cursor = typeof query.before === 'string' && /^\d+$/.test(query.before) ? Number(query.before) : 0
  const before = Number.isSafeInteger(cursor) && cursor > 0 ? cursor : null
  const { data, error } = await db.rpc('platform_user_events', { category, person:email, before_event:before })
  if (error && error.code !== '42501') console.error('Platform user logs unavailable', { code:error.code })
  const events = data?.slice(0,pageSize) ?? []
  const older = data && data.length > pageSize ? events.at(-1)?.event_id : undefined
  const filtered = category !== 'all' || Boolean(email)

  function logPath(next?: number) {
    const params = new URLSearchParams()
    if (category !== 'all') params.set('category',category)
    if (email) params.set('q',email)
    if (next) params.set('before',String(next))
    return '/platform/logs' + (params.size ? '?' + params : '')
  }

  return <main className={styles.page}>
    <header className={styles.header}>
      <Brand/>
      <Link href="/platform" className={buttonVariants({variant:'ghost'})}>
        <ArrowLeft aria-hidden="true"/>Back to platform
      </Link>
    </header>
    <div className={styles.heading}>
      <div>
        <span className={styles.role}><ShieldCheck size={15} aria-hidden="true"/>{superAdmin ? 'Super Admin' : 'Workspace Admin'}</span>
        <h1>User logs</h1>
        <p>{superAdmin ? 'Review sign-ins, account changes, and workspace access.'
          : 'Review sign-ins, account changes, and access for the workspaces you administer.'}</p>
      </div>
    </div>
    <section className={styles.directory} aria-labelledby="user-activity">
      <header className={styles.directoryHeader}>
        <h2 id="user-activity">Activity</h2>
        <span>Newest first</span>
      </header>
      <form action="/platform/logs" className={styles.logFilters}>
        <FilterSelect label="Event type" name="category" options={categories} value={category}/>
        <Field label="User or actor email"><input name="q" type="search" maxLength={254} defaultValue={email}/></Field>
        <div className={styles.logFilterActions}>
          <Button type="submit" variant="secondary">Apply filters</Button>
          {filtered && <Link href="/platform/logs" className={buttonVariants({variant:'ghost'})}>Clear filters</Link>}
        </div>
      </form>
      {error ? <p className={styles.empty} role="alert">{error.code === '42501'
        ? 'User logs require full staff management access in a workspace you administer.'
        : 'User logs are temporarily unavailable. Reload the page to try again.'}</p>
        : events.length ? <ul className={styles.list}>
          {events.map(event => <li key={event.event_id} className={styles.logRow}>
            <div>
              <strong>{eventLabels[event.event_code] ?? 'User activity'}</strong>
              {event.workspace_name && <small><bdi>{event.workspace_name}</bdi></small>}
            </div>
            <div>
              <span>{event.user_email ? <bdi>{event.user_email}</bdi> : 'Account unavailable'}</span>
              {event.actor_email && !event.same_user && <small>By <bdi>{event.actor_email}</bdi></small>}
            </div>
            <time dateTime={event.happened_at}>{formatPortalTime(event.happened_at)}</time>
          </li>)}
        </ul> : <p className={styles.empty}>{filtered || before ? 'No events match this view.' : 'No user activity recorded yet.'}</p>}
      {(before !== null || older) && <nav className={styles.pagination} aria-label="User log pages">
        {before !== null && <Link href={logPath()} className={buttonVariants({variant:'outline'})}>Newest events</Link>}
        {older && <Link href={logPath(older)} className={buttonVariants({variant:'outline'})}>Older events <ArrowRight aria-hidden="true"/></Link>}
      </nav>}
    </section>
  </main>
}
