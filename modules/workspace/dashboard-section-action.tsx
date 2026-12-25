'use server'

import { z } from 'zod'
import { dashboardSections, sectionParam, sectionPeriod, type DashboardSection } from './dashboard-range'
import { requireWorkspace } from './session'
import { canOpenWorkspaceView } from './navigation'
import { taskOperators } from './contracts'
import { ManagerSection, managerSections } from './manager-overview'
import { PersonalSection, personalSections } from './personal-section'

export async function changeDashboardRange(workspace:string,viewer:string,section:DashboardSection,selection:string,search:string) {
  if (!z.uuid().safeParse(workspace).success || !Object.hasOwn(dashboardSections,section) ||
    typeof selection!=='string' || selection.length>40 || typeof search!=='string' || search.length>4096)
    return {error:'Choose a valid date range.'}
  const ctx=await requireWorkspace(workspace)
  if (ctx.user!==viewer) return {error:'The signed-in account changed. Refresh to continue.'}
  const management=taskOperators.includes(ctx.role)
  const allowed=section==='mission-review' ? canOpenWorkspaceView('operations',ctx.role,ctx.features) && ctx.features.includes('tasks')
    : canOpenWorkspaceView('overview',ctx.role,ctx.features) && (management ? managerSections(ctx) : personalSections(ctx)).includes(section)
  if (!allowed) return {error:'This section is unavailable in your workspace.'}
  const query=Object.fromEntries(new URLSearchParams(search))
  if (selection==='default') delete query[sectionParam(section)]
  else query[sectionParam(section)]=selection
  if (section==='task-analytics') delete query.taskPage
  const period=sectionPeriod(section,selection,query)
  if (!period) return {error:'Choose a valid range of up to 93 days ending by today.'}
  return {period,content:section==='mission-review' || !management
    ? await PersonalSection({ctx,section,period}) : await ManagerSection({ctx,section,period,query})}
}
