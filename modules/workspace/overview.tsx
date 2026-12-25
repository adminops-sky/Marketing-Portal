import { Suspense } from 'react'
import Link from 'next/link'
import { Plus, Plug } from 'lucide-react'
import { SalesOverview } from '@/modules/crm/overview'
import { SectionLinks } from './dashboard-section-links'
import { buttonVariants } from '@/components/ui/button'
import { commandCenterAnalytics } from './command-center-data'
import { chartPeriodParams, type PeriodQuery } from './command-center-period'
import { sourceAdmins, taskOperators } from './contracts'
import { dashboardGroups, type DashboardSection } from './dashboard-range'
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
  return <>
    <OverviewHeading ctx={ctx} sections={sections}/>
    <div className={styles.dashboard}><Suspense><SalesOverview ctx={ctx}/></Suspense>{sections.map(section=><DashboardRangeRegion key={section} ctx={ctx} section={section} query={query} render={period=>{
      const key=chartPeriodParams(period).toString()
      let pending=mission.get(key)
      if (!pending && section!=='listening-activity' && ctx.features.includes('tasks')) {
        pending=loadMissionControl(ctx,true,false,period)
        mission.set(key,pending)
      }
      return <PersonalSection ctx={ctx} section={section} period={period} pending={pending}/>
    }}/>)}</div>
  </>
}

function ManagerOverview({ctx,query}:{ctx:Context;query:PeriodQuery}) {
  const sections=managerSections(ctx)
  const reports=Object.groupBy(sections,section=>dashboardGroups[section])
  const ranges=new Map<string,ReturnType<typeof commandCenterAnalytics>>()
  return <>
    <OverviewHeading ctx={ctx} sections={sections} management/>
    <div className={styles.dashboard}>
      <Suspense><SalesOverview ctx={ctx}/></Suspense>
      {Object.entries(reports).map(([group,items])=><section key={group} className={styles.dashboard} aria-label={group}>
        {group!=='Team' && items && items.length>1 && <h2>{group}</h2>}
        {items?.map(section=><DashboardRangeRegion key={section} ctx={ctx} section={section} query={query} render={period=>{
          let pending=ranges.get(chartPeriodParams(period).toString())
          if (!pending && section!=='management-advisor') {
            pending=commandCenterAnalytics(ctx,period)
            ranges.set(chartPeriodParams(period).toString(),pending)
          }
          return <ManagerSection ctx={ctx} section={section} period={period} query={query} pending={pending}/>
        }}/>)}
      </section>)}
    </div>
  </>
}

function OverviewHeading({ctx,sections,management=false}:{ctx:Context;sections:DashboardSection[];management?:boolean}) {
  return <header className={styles.overviewHeading}>
    <div>
      <h1>Command center</h1>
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
