import { Suspense, type ReactNode } from 'react'
import { DashboardRangeSlot } from './dashboard-range-slot'
import { initialSectionPeriod, type DashboardPeriod, type DashboardSection } from './dashboard-range'
import type { PeriodQuery } from './command-center-period'
import type { requireWorkspace } from './session'

export function DashboardRangeRegion({ctx,section,query,render}:{
  ctx:Awaited<ReturnType<typeof requireWorkspace>>;section:DashboardSection;query:PeriodQuery;render:(period:DashboardPeriod)=>ReactNode
}) {
  const {period,selection}=initialSectionPeriod(section,query)
  return <DashboardRangeSlot key={ctx.workspace.id+':'+ctx.user+':'+section+':'+selection}
    workspace={ctx.workspace.id} viewer={ctx.user} section={section} selection={selection} period={period}>
    <Suspense fallback={<p data-dashboard-loading="" className="p-4 text-sm" role="status">Loading section…</p>}>{render(period)}</Suspense>
  </DashboardRangeSlot>
}
