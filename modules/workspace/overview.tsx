import { Suspense, type ReactNode } from 'react'
import Link from 'next/link'
import { Plus, Plug } from 'lucide-react'
import { SectionLinks } from './dashboard-section-links'
import { buttonVariants } from '@/components/ui/button'
import { commandCenterAnalytics } from './command-center-data'
import { chartPeriodParams, type PeriodQuery } from './command-center-period'
import { sourceAdmins, taskOperators } from './contracts'
import { dashboardGroups, initialSectionPeriod, type DashboardPeriod, type DashboardSection } from './dashboard-range'
import { AttentionLine } from './dashboard-summary'
import { DashboardRangeRegion } from './dashboard-range-region'
import { ManagerSection, managerSections } from './manager-overview'
import { loadMissionControl } from './mission-control-data'
import { workspaceViewPath } from './navigation'
import { PersonalSection, personalSections } from './personal-section'
import { ReportsTo } from './reporting-lines'
import type { requireWorkspace } from './session'
import styles from './command-center.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

export function Overview({ctx,query={}}:{ctx:Context;query?:PeriodQuery}) {
  if (taskOperators.includes(ctx.role)) return <ManagerOverview ctx={ctx} query={query}/>
  const sections=personalSections(ctx)
  const mission=new Map<string,ReturnType<typeof loadMissionControl>>()
  const load=(period:DashboardPeriod)=>{
    const key=chartPeriodParams(period).toString()
    const pending=mission.get(key) ?? loadMissionControl(ctx,true,false,period)
    mission.set(key,pending)
    return pending
  }
  const tasks=ctx.features.includes('tasks')
  const board=workspaceViewPath(ctx.workspace.id,'tasks')+'?layout=board'
  const {period}=initialSectionPeriod('task-review',query)
  return <>
    <OverviewHeading ctx={ctx} sections={sections} attention={tasks && <AttentionLine period={period.label}
      counts={load(period).then(({data})=>data?.review ? {
        overdue:data.review.overdue ?? 0,review:data.review.waiting ?? data.review.in_review,href:'#dashboard-work-queue',reviewHref:board,
      } : null)}/>}/>
    <div className={styles.dashboard}>{sections.map(section=><DashboardRangeRegion key={section} ctx={ctx} section={section} query={query} render={period=>{
      return <PersonalSection ctx={ctx} section={section} period={period}
        pending={tasks && section!=='listening-activity' ? load(period) : undefined}/>
    }}/>)}</div>
  </>
}

function ManagerOverview({ctx,query}:{ctx:Context;query:PeriodQuery}) {
  const sections=managerSections(ctx)
  const reports=Object.groupBy(sections,section=>dashboardGroups[section])
  const ranges=new Map<string,ReturnType<typeof commandCenterAnalytics>>()
  const load=(period:DashboardPeriod)=>{
    const key=chartPeriodParams(period).toString()
    const pending=ranges.get(key) ?? commandCenterAnalytics(ctx,period)
    ranges.set(key,pending)
    return pending
  }
  const {period}=initialSectionPeriod('team-totals',query)
  return <>
    <OverviewHeading ctx={ctx} sections={sections} management attention={<AttentionLine period={period.label}
      counts={load(period).then(data=>data && (data.tasks || data.listening) ? {
        overdue:data.tasks?.overdue,review:data.tasks?.review,signals:data.listening?.pending,
        href:'#dashboard-member-progress',reviewHref:workspaceViewPath(ctx.workspace.id,'tasks')+'?layout=board',
      } : null)}/>}/>
    <div className={styles.dashboard}>
      {Object.entries(reports).map(([group,items])=><section key={group} aria-label={group}
        className={styles.dashboard+(group==='Clients and projects' && items && items.length>1 ? ' '+styles.pair : '')}>
        {group!=='Team' && items && items.length>1 && <h2>{group}</h2>}
        {items?.map(section=><DashboardRangeRegion key={section} ctx={ctx} section={section} query={query} render={period=>{
          return <ManagerSection ctx={ctx} section={section} period={period} query={query}
            pending={section==='management-advisor' ? undefined : load(period)}/>
        }}/>)}
      </section>)}
    </div>
  </>
}

function OverviewHeading({ctx,sections,attention,management=false}:{ctx:Context;sections:DashboardSection[];attention:ReactNode;management?:boolean}) {
  return <header className={styles.overviewHeading}>
    <div>
      <h1>Command center</h1>
      {attention && <Suspense fallback={<p className={styles.attention} role="status">Checking what needs attention…</p>}>{attention}</Suspense>}
      {management && <ReportsTo ctx={ctx}/>}
    </div>
    <div className={styles.actions}>
      <SectionLinks sections={sections}/>
      {sourceAdmins.includes(ctx.role) && ctx.features.includes('integrations') && ctx.features.includes('portfolio') &&
        <Link href={workspaceViewPath(ctx.workspace.id,'integrations')+'#meta'} className={buttonVariants({variant:'ghost',size:'lg'})}><Plug aria-hidden="true"/>Meta API</Link>}
      {ctx.features.includes('tasks') && (ctx.features.includes('projects') || ctx.features.includes('accounts')) && ctx.sectionLevels.tasks!=='view' && management &&
        <Link href={workspaceViewPath(ctx.workspace.id,'tasks')+'?create=1#new-task'} className={buttonVariants({size:'lg'})}><Plus aria-hidden="true"/>New task</Link>}
    </div>
  </header>
}
