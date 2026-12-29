'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Person } from './person'
import { DashboardLink } from './dashboard-navigation'
import { Search } from 'lucide-react'
import { Empty } from '@/components/fields'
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
    <header className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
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
    {visible.length > 0 ? <>{active.length > 0 && <div className={styles.members} style={{'--metrics':(showTasks ? 3 : 0)+(showTime ? 1 : 0)} as React.CSSProperties}>
    {/* On a wide screen the labels stand once above the columns. Every value keeps its own label for a screen reader. */}
    <p className={styles.memberLabels} aria-hidden="true"><span>Member</span>{showTasks && <><span>Assigned</span><span>Progress</span><span>Review rating</span></>}{showTime && <span>Logged hours</span>}</p>
    <ul>
      {active.map(member=>{
        const completion = member.assigned ? Math.round(member.finished * 100 / member.assigned) : 0
        return <li key={member.id}>
          <div className={styles.member}>
            {member.profile ? <Link prefetch={false} className="name-link" href={member.profile}><Person id={member.id} name={member.name}/></Link>
              : <strong className="font-semibold"><Person id={member.id} name={member.name}/></strong>}
            <p>{[...new Set([member.jobTitle,member.role,member.department])].filter(Boolean).join(' · ')}</p>
          </div>
          {(showTasks || showTime) && <dl>
            {showTasks && <>
              <div><dt>Assigned</dt>
                <dd><DashboardLink prefetch={false} className={styles.textLink} href={member.tasks} applyRange="range-task-analytics"
                  aria-label={member.assigned + ' assigned tasks for ' + member.name}>{member.assigned}</DashboardLink></dd>
                {member.overdue > 0 && <dd className={styles.note}>{member.overdue} overdue</dd>}
              </div>
              <div><dt>Progress</dt>
                <dd className={styles.progress}>{member.assigned ? completion + '%' : '—'}
                  {member.assigned > 0 && <Progress max={member.assigned} value={member.finished} aria-label={member.name + ' task completion'}/>}</dd>
                <dd className={styles.note}>{member.finished} of {member.assigned} finished. {member.review} in review.</dd>
              </div>
              <div><dt>Review rating</dt>
                <dd>{member.rating === null ? '—' : member.rating + ' / 5'}</dd>
                {member.rated > 0 && <dd className={styles.note}>{member.rated} rated</dd>}
              </div>
            </>}
            {showTime && <div><dt>Logged hours</dt>
              <dd>{hours(member.seconds)} h</dd>
              {showTasks && <dd className={styles.note}>{hours(member.taskSeconds)} h on tasks</dd>}
            </div>}
          </dl>}
        </li>
      })}
    </ul></div>}
    {quiet.length > 0 && <div className="grid gap-3 border-t px-4 py-4">
      <h3 className="text-sm font-semibold">Nothing recorded in {period}</h3>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,11rem),1fr))] gap-x-6 gap-y-3" aria-label="Members with nothing recorded">
        {quiet.map(member => <li key={member.id} className={styles.member}>
          {member.profile ? <Link prefetch={false} className="name-link" href={member.profile}><Person id={member.id} name={member.name}/></Link> : <strong className="font-semibold"><Person id={member.id} name={member.name}/></strong>}
          <p>{member.jobTitle || member.role}</p>
        </li>)}
      </ul>
    </div>}</> : <Empty role="status" title={term ? 'No matching team members' : 'No team members are assigned'}/>}
  </section>
}
