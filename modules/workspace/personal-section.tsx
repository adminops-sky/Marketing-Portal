import { DashboardTotals, DueTasks } from './dashboard-summary'
import { AudioLines, ClipboardList, Flag, FolderKanban } from 'lucide-react'
import { Empty } from '@/components/fields'
import { formatPortalTime } from '@/lib/portal-time'
import { CommandCenterCharts } from './command-center-charts'
import { personalListeningActivity } from './command-center-data'
import type { DashboardPeriod, DashboardSection } from './dashboard-range'
import { personalTotals, projectNames } from './data'
import { loadMissionControl } from './mission-control-data'
import { canOpenWorkspaceView, workspaceViewPath } from './navigation'
import type { requireWorkspace } from './session'
import { TaskReviewSummary } from './task-review-summary'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

export function personalSections(ctx:Context):DashboardSection[] {
  const tasks=ctx.features.includes('tasks')
  const sections:DashboardSection[]=tasks ? ['task-review','personal-totals','work-queue'] : ['personal-totals']
  if (ctx.listening) {
    if (tasks) sections.push('listening-activity')
    else sections.unshift('listening-activity')
  }
  return sections
}

export async function PersonalSection({ctx,section,period,pending}:{
  ctx:Context;section:DashboardSection;period:DashboardPeriod;pending?:ReturnType<typeof loadMissionControl>
}) {
  if (section==='listening-activity') {
    const listening=await personalListeningActivity(ctx,period)
    if (!listening) return <Empty title="Listening activity could not load">Apply the range again to retry.</Empty>
    return <section className="panel" aria-label="Listening activity">
      <CommandCenterCharts series={listening.series} breakdown={listening.breakdown}
        period="range" trend="Collection activity" distribution="Signal sentiment" unit="Signals"/>
      {listening.lastSync && <footer className="panel-footer">Last successful sync · {formatPortalTime(listening.lastSync)}</footer>}
    </section>
  }
  const totals=section==='personal-totals' ? personalTotals(ctx).catch(()=>null) : null
  const mission=await (pending ?? (ctx.features.includes('tasks') ? loadMissionControl(ctx,true,false,period) : null))
  const review=mission?.data?.review
  if (section==='task-review' || section==='mission-review' || section==='work-queue') {
    const queue=mission?.data?.queue
    const names=section!=='task-review' && queue ? await projectNames(ctx,queue.map(task=>task.project_id)) : null
    const upcoming=names && queue
      ? <DueTasks title={mission?.mine ? 'My next tasks' : 'Due next'} today={period.today} overdue={review?.overdue}
          href={workspaceViewPath(ctx.workspace.id,'tasks')} tasks={queue.map(task=>({
            ...task,due:task.due_on,project:task.project_id ? names.get(task.project_id) ?? 'Project' : 'Client account',
          }))}/> : null
    if (section==='work-queue') return upcoming ?? <Empty title="Work queue could not load">Refresh the page to try again.</Empty>
    return <TaskReviewSummary mine={mission?.mine ?? false} period={period.label} totals={review ?? null}
      trend={mission?.data?.trend ?? []} upcoming={upcoming}/>
  }
  const metrics=await totals
  if (!metrics) return <Empty title="Dashboard totals could not load">Refresh the page to try again.</Empty>
  const cards=[
    ...(metrics.signals!==undefined && metrics.review_queue!==undefined ? [{name:'Collected signals',value:metrics.signals,note:metrics.sources+' registered sources',icon:AudioLines,route:'signals' as const},
    {name:'Awaiting review',value:metrics.review_queue,note:metrics.negative+' negative classifications',icon:Flag,route:'signals' as const}] : []),
    ...(review ? [{name:'Open tasks',value:review.open ?? review.active+review.in_review,note:(review.waiting ?? review.in_review)+' in review'+(review.overdue===undefined ? '' : ' · '+review.overdue+' overdue'),icon:ClipboardList,route:'tasks' as const}] : []),
    ...(metrics.projects!==null ? [{name:'Projects',value:metrics.projects,note:'Work and listening projects',icon:FolderKanban,route:'projects' as const}] : []),
  ].filter(card=>canOpenWorkspaceView(card.route,ctx.role,ctx.features))
  return <DashboardTotals label="Your dashboard totals" metrics={cards.map(({route,name,...card})=>({
    ...card,title:name,href:workspaceViewPath(ctx.workspace.id,route),
  }))}/>
}
