import { Suspense, type ComponentProps, type ReactNode } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { DashboardRangeSlot } from './dashboard-range-slot'
import { dashboardSections, initialSectionPeriod, type DashboardPeriod, type DashboardSection } from './dashboard-range'
import type { PeriodQuery } from './command-center-period'
import type { requireWorkspace } from './session'
import styles from './command-center.module.css'

export function DashboardRangeRegion({ctx,section,query,dates,advisor,render}:Pick<ComponentProps<typeof DashboardRangeSlot>,'dates'|'advisor'> & {
  ctx:Awaited<ReturnType<typeof requireWorkspace>>;section:DashboardSection;query:PeriodQuery;render:(period:DashboardPeriod)=>ReactNode
}) {
  const {period,selection}=initialSectionPeriod(section,query)
  return <DashboardRangeSlot key={ctx.workspace.id+':'+ctx.user+':'+section+':'+selection}
    workspace={ctx.workspace.id} viewer={ctx.user} {...{section,selection,period,dates,advisor}}>
    <Suspense fallback={<div role="status" data-dashboard-loading="" className={styles.loading} data-short={section.endsWith('totals') || undefined}>
      <span className="sr-only">Loading {dashboardSections[section][0].toLowerCase()}…</span>
      <Skeleton/>
    </div>}>{render(period)}</Suspense>
  </DashboardRangeSlot>
}
