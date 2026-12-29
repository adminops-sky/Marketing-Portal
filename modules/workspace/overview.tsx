import { Suspense, type ReactNode } from 'react'
import Link from 'next/link'
import { Plus, Plug } from 'lucide-react'
import { SectionLinks } from './dashboard-section-links'
import { buttonVariants } from '@/components/ui/button'
import { crmAccess } from '@/modules/crm/access'
import { groupBy } from '@/lib/group-by'
import { ClientAttention } from './client-attention'
import { commandCenterAnalytics } from './command-center-data'
import { chartPeriodParams, type PeriodQuery } from './command-center-period'
import { sourceAdmins, taskOperators } from './contracts'
import { currentSections, dashboardGroups, pagePeriod, sectionLimit, sectionParam, type DashboardPeriod, type DashboardSection } from './dashboard-range'
import { AttentionLine } from './dashboard-summary'
import { DashboardRangeRegion } from './dashboard-range-region'
import { PageDates } from './date-menu'
import { ManagerSection, managerSections } from './manager-overview'
import { loadMissionControl } from './mission-control-data'
import { workspaceViewPath } from './navigation'
import { PersonalSection, personalSections } from './personal-section'
import { ReportsTo } from './reporting-lines'
import type { requireWorkspace } from './session'
import styles from './command-center.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

/** The dates of the page. A section can differ only when there is another one to compare it with. */
function pageDates(sections:DashboardSection[],query:PeriodQuery) {
  const dated=sections.filter(section=>!currentSections.includes(section))
  const limit=Math.min(...dated.map(sectionLimit))
  // An older link can date the only section there is. The menu of the page then shows those dates.
  const only=dated.length===1 && query[sectionParam(dated[0])]
  return {...pagePeriod(only ? {...query,range:only} : query,limit),limit,shown:dated.length>0,
    of:(section:DashboardSection)=>dated.length>1 && dated.includes(section) ? 'follow' as const : undefined}
}

/** Who opens Today in the CRM sees these clients there. Without a skeleton, because most people have nothing here. */
const attention=(ctx:Context)=>ctx.features.includes('accounts') && <Suspense><OwnClients ctx={ctx}/></Suspense>
async function OwnClients({ctx}:{ctx:Context}) {
  return !(await crmAccess(ctx)).pages.includes('crmToday') && <ClientAttention ctx={ctx}/>
}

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
  const page=pageDates(sections,query)
  return <>
    <OverviewHeading ctx={ctx} sections={sections} dates={page} attention={tasks && <AttentionLine period={page.period.label}
      counts={load(page.period).then(({data})=>data?.review ? {
        overdue:data.review.overdue ?? 0,review:data.review.waiting ?? data.review.in_review,href:'#dashboard-work-queue',reviewHref:board,
      } : null)}/>}/>
    <div className={styles.dashboard}>{attention(ctx)}{sections.map(section=><DashboardRangeRegion key={section} ctx={ctx} section={section} query={query} dates={page.of(section)}
      render={period=><PersonalSection ctx={ctx} section={section} period={period}
        pending={tasks && section!=='listening-activity' ? load(period) : undefined}/>}/>)}</div>
  </>
}

function ManagerOverview({ctx,query}:{ctx:Context;query:PeriodQuery}) {
  const sections=managerSections(ctx)
  const reports=groupBy(sections,section=>dashboardGroups[section])
  const ranges=new Map<string,ReturnType<typeof commandCenterAnalytics>>()
  const load=(period:DashboardPeriod)=>{
    const key=chartPeriodParams(period).toString()
    const pending=ranges.get(key) ?? commandCenterAnalytics(ctx,period)
    ranges.set(key,pending)
    return pending
  }
  const page=pageDates(sections,query)
  const advisor={canConfigure:(ctx.role==='owner' || ctx.role==='admin') && ctx.sectionLevels.tasks==='full'}
  return <>
    <OverviewHeading ctx={ctx} sections={sections} dates={page} management attention={<AttentionLine period={page.period.label}
      counts={load(page.period).then(({data})=>data && (data.tasks || data.listening) ? {
        overdue:data.tasks?.overdue,review:data.tasks?.review,signals:data.listening?.pending,
        href:'#dashboard-member-progress',reviewHref:workspaceViewPath(ctx.workspace.id,'tasks')+'?layout=board',
      } : null)}/>}/>
    <div className={styles.dashboard}>
      {attention(ctx)}
      {[...reports].map(([group,items])=><section key={group} aria-label={group}
        className={styles.dashboard+(group==='Clients and projects' && items.length>1 ? ' '+styles.pair : '')}>
        {group!=='Team' && items.length>1 && <h2>{group}</h2>}
        {items.map(section=><DashboardRangeRegion key={section} ctx={ctx} section={section} query={query} dates={page.of(section)}
          advisor={section==='task-analytics' ? advisor : undefined}
          render={period=><ManagerSection ctx={ctx} section={section} period={period} query={query} pending={load(period)}/>}/>)}
      </section>)}
    </div>
  </>
}

function OverviewHeading({ctx,sections,dates,attention,management=false}:{
  ctx:Context;sections:DashboardSection[];dates:ReturnType<typeof pageDates>;attention:ReactNode;management?:boolean
}) {
  return <header className={styles.overviewHeading}>
    <div>
      <h1>Overview</h1>
      {attention && <Suspense fallback={<p className={styles.attention} role="status">Checking what needs attention…</p>}>{attention}</Suspense>}
      {management && <ReportsTo ctx={ctx}/>}
    </div>
    <div className={styles.actions}>
      {dates.shown && <PageDates selection={dates.selection} period={dates.period} limit={dates.limit}/>}
      <SectionLinks sections={sections}/>
      {sourceAdmins.includes(ctx.role) && ctx.features.includes('integrations') && ctx.features.includes('portfolio') &&
        <Link href={workspaceViewPath(ctx.workspace.id,'integrations')+'?setup=meta#meta'} className={buttonVariants({variant:'ghost',size:'lg'})+' '+styles.wide}><Plug aria-hidden="true"/>Meta API</Link>}
      {ctx.features.includes('tasks') && (ctx.features.includes('projects') || ctx.features.includes('accounts')) && ctx.sectionLevels.tasks!=='view' && management &&
        <Link href={workspaceViewPath(ctx.workspace.id,'tasks')+'?create=1#new-task'} className={buttonVariants({size:'lg'})}><Plus aria-hidden="true"/>New task</Link>}
    </div>
  </header>
}
