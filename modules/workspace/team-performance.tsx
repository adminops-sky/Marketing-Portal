'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Person } from './person'
import { DashboardLink } from './dashboard-navigation'
import { Search } from 'lucide-react'
import { Empty, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import type { CommandCenterAnalytics } from './command-center-data'
import styles from './command-center.module.css'

type Member = Pick<CommandCenterAnalytics['members'][number],
  'id'|'name'|'department'|'jobTitle'|'role'|'assigned'|'finished'|'overdue'|'review'|'rating'|'rated'|'seconds'|'taskSeconds'> & { profile?: string; tasks: string }

const hours = (seconds: number) => (seconds / 3600).toLocaleString('en', { maximumFractionDigits: 1 })

export function TeamPerformance({ members, showTasks, showTime, period, hoursHref }: {
  members: Member[]; showTasks: boolean; showTime: boolean; period:string; hoursHref:string
}) {
  const [query, setQuery] = useState('')
  const term = query.trim().toLocaleLowerCase()
  const visible = term ? members.filter(member => [member.name, member.jobTitle, member.role].some(value => value?.toLocaleLowerCase().includes(term))) : members

  // People with nothing recorded or waiting stay visible, but in one short list below the results.
  const quiet = visible.filter(member => !member.assigned && !member.seconds && !member.overdue && !member.review)
  const active = visible.filter(member => !quiet.includes(member)).sort((a,b) => b.assigned-a.assigned || b.seconds-a.seconds)

  return <section id="team-performance" aria-label="Member results">
    <header className="flex flex-wrap items-center justify-between gap-3 p-4">
      <div>
        {showTime && <Link prefetch={false} className={styles.textLink} href={hoursHref}>View weekly hour targets</Link>}
      </div>
      {members.length > 0 && <label className="team-member-search">
        <span className="sr-only">Search team by name or title</span>
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true"/>
        <Input type="search" placeholder="Search name or title…" value={query}
          maxLength={120} onChange={event=>setQuery(event.target.value)}/>
      </label>}
    </header>
    {visible.length > 0 ? <>{active.length > 0 && <ul className="divide-y border-t">
      {active.map(member=>{
        const completion = member.assigned ? Math.round(member.finished * 100 / member.assigned) : 0
        return <li key={member.id} className="grid items-start gap-3 px-4 py-3 lg:grid-cols-[minmax(10rem,1fr)_minmax(0,2fr)] lg:gap-5">
          <div className="min-w-0">
            {member.profile ? <Link prefetch={false} className="name-link inline-flex min-h-10 items-center wrap-anywhere"
              href={member.profile}><Person id={member.id} name={member.name}/></Link>
              : <strong className="inline-flex min-h-10 items-center font-semibold wrap-anywhere"><Person id={member.id} name={member.name}/></strong>}
            <p className="text-xs text-muted-foreground wrap-anywhere">{[...new Set([member.jobTitle,member.role,member.department])].filter(Boolean).join(' · ')}</p>
          </div>
          {(showTasks || showTime) && <dl className="grid grid-cols-2 gap-x-3 gap-y-3 text-sm sm:grid-cols-[repeat(auto-fit,minmax(6rem,1fr))]">
            {showTasks && <>
              <div><dt className="text-xs text-muted-foreground">Assigned</dt>
                <dd className="mt-1 font-semibold tabular-nums"><DashboardLink prefetch={false} className={styles.textLink} href={member.tasks} applyRange="range-task-analytics"
                  aria-label={member.assigned + ' assigned tasks for ' + member.name}>{member.assigned}</DashboardLink></dd>
                {member.overdue > 0 && <dd className="text-xs text-muted-foreground">{member.overdue} overdue</dd>}
              </div>
              <div><dt className="text-xs text-muted-foreground">Progress</dt>
                <dd className="mt-1 font-semibold tabular-nums">{member.assigned ? completion + '%' : '—'}</dd>
                {member.assigned > 0 && <dd><Progress className={styles.completion} max={member.assigned} value={member.finished} aria-label={member.name + ' task completion'}/></dd>}
                <dd className="text-xs text-muted-foreground">{member.finished} of {member.assigned} finished. {member.review} in review.</dd>
              </div>
              <div><dt className="text-xs text-muted-foreground">Review rating</dt>
                <dd className="mt-1 font-semibold tabular-nums">{member.rating === null ? '—' : member.rating + ' / 5'}</dd>
                {member.rated > 0 && <dd className="text-xs text-muted-foreground">{member.rated} rated</dd>}
              </div>
            </>}
            {showTime && <div><dt className="text-xs text-muted-foreground">Logged hours</dt>
              <dd className="mt-1 font-semibold tabular-nums">{hours(member.seconds)} h</dd>
              {showTasks && <dd className="text-xs text-muted-foreground">{hours(member.taskSeconds)} h on tasks</dd>}
            </div>}
          </dl>}
        </li>
      })}
    </ul>}
    {quiet.length > 0 && <div className="border-t px-4 py-3">
      <h3 className="text-sm font-semibold">Nothing recorded in {period}</h3>
      <ul className="mt-1 grid grid-cols-[repeat(auto-fill,minmax(min(100%,9rem),1fr))] gap-x-4" aria-label="Members with nothing recorded">
        {quiet.map(member => <li key={member.id} className="min-w-0 py-1.5 text-sm wrap-anywhere">
          {member.profile ? <Link prefetch={false} className="name-link" href={member.profile}><Person id={member.id} name={member.name}/></Link> : <strong className="font-semibold"><Person id={member.id} name={member.name}/></strong>}
          <small className="block text-xs text-muted-foreground">{member.jobTitle || member.role}</small>
        </li>)}
      </ul>
    </div>}</> : <Empty role="status"><EmptyHeader>
      <EmptyTitle>{term ? 'No matching team members' : 'No team members are assigned'}</EmptyTitle>
    </EmptyHeader></Empty>}
  </section>
}
