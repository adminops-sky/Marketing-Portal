import { Suspense } from 'react'
import Link from 'next/link'
import { ArrowUpRight, BriefcaseBusiness, CalendarCheck, ClipboardList, Clock3, FolderKanban, Megaphone } from 'lucide-react'
import { initialSectionPeriod } from './dashboard-range'
import type { PeriodQuery } from './command-center-period'
import { DashboardRangeRegion } from './dashboard-range-region'
import { PersonalSection } from './personal-section'
import { LiveTime } from '@/components/live-time'
import { PageHeading } from '@/components/page-heading'
import { buttonVariants } from '@/components/ui/button'
import { workspaceViewName, workspaceViewPath } from './navigation'
import { type requireWorkspace } from './session'
import { canViewTeamTime } from './time-management'
import { loadMissionControl } from './mission-control-data'
import styles from './operations.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

export function Operations({ctx,query}: {ctx:Context;query:PeriodQuery}) {
  const wid = ctx.workspace.id
  const {period} = initialSectionPeriod('mission-review',query)
  const canSeeTime = ctx.features.includes('time')
  const canSeeTasks = ctx.features.includes('tasks')
  const mission = canSeeTasks || canSeeTime ? loadMissionControl(ctx,canSeeTasks,canSeeTime,period) : undefined
  const destinations = [
    { view: 'accounts', name: 'Clients', description: 'Health, contract and people of each client', icon: BriefcaseBusiness, query: '' },
    { view: 'projects', name: 'Projects', description: 'Project work and deadlines', icon: FolderKanban, query: '' },
    { view: 'campaigns', name: 'Campaigns', description: 'Planned and active campaigns', icon: Megaphone, query: '' },
    ...(canViewTeamTime(ctx.role)
      ? [{ view: 'time' as const, name: 'Fortnight review',
        description: ctx.sectionLevels.time === 'view' ? 'Pending time from both weeks' : 'Approve time from both weeks',
        icon: CalendarCheck, query: '?scope=review&period=2w&status=pending' }]
      : []),
  ] as const
  const links = destinations.filter(item=>ctx.features.includes(item.view)).map(item=>({...item,href:workspaceViewPath(wid,item.view)+item.query}))

  return <>
    <PageHeading title={workspaceViewName('operations')}
      description={canSeeTasks ? 'See how much work came in, where it stands and what is due next.' : 'Open the tools available in this workspace.'}
      action={<div className={styles.headingActions}>
        {canSeeTime && <Link className={buttonVariants({variant:'outline',size:'lg'})} href={workspaceViewPath(wid,'time')}>
          <Clock3 aria-hidden="true"/>Time tracker
        </Link>}
        {canSeeTasks && <Link className={buttonVariants({size:'lg'})} href={workspaceViewPath(wid,'tasks')+'?layout=board'}>
          <ClipboardList aria-hidden="true"/>Task board
        </Link>}
      </div>}/>
    <div className={styles.panelStack}>
      {canSeeTime && mission && <Suspense>
        <MissionTimerPanel mission={mission}/>
      </Suspense>}
      {canSeeTasks && <DashboardRangeRegion ctx={ctx} section="mission-review" query={query} dates="own"
        render={selected=><PersonalSection ctx={ctx} section="mission-review" period={selected} pending={mission}/>}/>}
      {links.length>0 && <nav aria-label="Work and approvals" className="panel">
        <ul className={styles.missionLinks}>
          {links.map(({ href, name, description, icon: Icon }) =>
            <li key={name}><Link href={href}>
              <Icon size={16} aria-hidden="true"/>
              <span><strong>{name}</strong><small>{description}</small></span>
              <ArrowUpRight size={15} aria-hidden="true"/>
            </Link></li>)}
        </ul>
      </nav>}
    </div>
  </>
}

async function MissionTimerPanel({mission}:{mission:ReturnType<typeof loadMissionControl>}) {
  const {data}=await mission
  if (!data) return <p className={styles.missionHint} role="status">Timer status could not load.</p>
  const {timers,running,paused}=data
  if (!timers.length) return null
  return <section className="panel" aria-label="Current timers">
    <header className="panel-header">
      <h2>My timers</h2>
      <p>{running} running · {paused} paused</p>
    </header>
    <ul className={styles.missionTimers} aria-label="Recent active task timers">
      {timers.map(timer=><li key={timer.id}>
        <div className={styles.missionTimerTask}>
          <strong><bdi>{timer.title || timer.note || 'Task timer'}</bdi></strong>
          <small data-running={timer.state==='running'}>{timer.state==='running'?'Running':'Paused'}</small>
        </div>
        <span className={styles.missionElapsed}><LiveTime elapsed={timer.elapsed_seconds} resumed={timer.resumed_at}/></span>
      </li>)}
    </ul>
  </section>
}
