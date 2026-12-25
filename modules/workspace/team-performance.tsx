'use client'

import { useState } from 'react'
import Link from 'next/link'
import { DashboardLink } from './dashboard-navigation'
import { Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import type { CommandCenterAnalytics } from './command-center-data'

type Member = Pick<CommandCenterAnalytics['members'][number],
  'id'|'name'|'department'|'jobTitle'|'role'|'assigned'|'finished'|'overdue'|'review'|'rating'|'rated'|'seconds'|'taskSeconds'> & { profile?: string; tasks: string }

const hours = (seconds: number) => (seconds / 3600).toLocaleString('en', { maximumFractionDigits: 1 })

export function TeamPerformance({ members, showTasks, showTime, period, hoursHref }: {
  members: Member[]; showTasks: boolean; showTime: boolean; period:string; hoursHref:string
}) {
  const [query, setQuery] = useState('')
  const term = query.trim().toLocaleLowerCase()
  const visible = term ? members.filter(member => [member.name, member.jobTitle, member.role].some(value => value?.toLocaleLowerCase().includes(term))) : members

  return <section id="team-performance" className="panel" aria-label="Member results">
    <header className="panel-header flex-wrap items-end gap-3">
      <div>
        <p>{showTasks && 'Tasks created in ' + period}{showTasks && showTime && ' · '}{showTime && <Link prefetch={false} className="quiet-link" href={hoursHref}>Hours logged in {period} · View targets</Link>}</p>
      </div>
      {members.length > 0 && <label className="team-member-search">
        <span className="sr-only">Search team by name or title</span>
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true"/>
        <Input type="search" placeholder="Search name or title…" value={query}
          maxLength={120} onChange={event=>setQuery(event.target.value)}/>
      </label>}
    </header>
    {visible.length > 0 ? <ul className="divide-y border-t">
      {visible.map(member=>{
        const completion = member.assigned ? Math.round(member.finished * 100 / member.assigned) : 0
        return <li key={member.id} className="grid items-start gap-3 px-4 py-3 lg:grid-cols-[minmax(10rem,1fr)_minmax(0,2fr)] lg:gap-5 sm:px-5">
          <div className="min-w-0">
            {member.profile ? <Link prefetch={false} className="quiet-link inline-flex min-h-10 items-center font-semibold wrap-anywhere"
              href={member.profile}><bdi>{member.name}</bdi></Link>
              : <strong className="inline-flex min-h-10 items-center font-semibold wrap-anywhere"><bdi>{member.name}</bdi></strong>}
            <p className="text-xs text-muted-foreground wrap-anywhere">{[...new Set([member.jobTitle,member.role,member.department])].filter(Boolean).join(' · ')}</p>
          </div>
          {(showTasks || showTime) && <dl className="grid grid-cols-2 gap-x-3 gap-y-3 text-sm sm:grid-cols-[repeat(auto-fit,minmax(6rem,1fr))]">
            {showTasks && <>
              <div><dt className="text-xs text-muted-foreground">Assigned</dt>
                <dd className="mt-1 font-semibold tabular-nums"><DashboardLink prefetch={false} className="quiet-link" href={member.tasks} applyRange="range-task-analytics"
                  aria-label={member.assigned + ' assigned tasks for ' + member.name}>{member.assigned}</DashboardLink></dd>
                {member.overdue > 0 && <dd className="text-xs text-muted-foreground">{member.overdue} overdue</dd>}
              </div>
              <div><dt className="text-xs text-muted-foreground">Progress</dt>
                <dd className="mt-1 font-semibold tabular-nums">{member.assigned ? completion + '%' : '—'}</dd>
                {member.assigned > 0 && <dd><progress className="team-completion" max={member.assigned} value={member.finished} aria-label={member.name + ' task completion'}/></dd>}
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
    </ul> : <p className="px-5 pb-5 text-sm text-muted-foreground" role="status">
      {term ? 'No matching team members.' : 'No team members are assigned.'}
    </p>}
  </section>
}
