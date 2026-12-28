import { DashboardTotals, DueTasks } from './dashboard-summary'
import { AudioLines, ClipboardList, Flag, FolderKanban } from 'lucide-react'
import { LoadFailure } from '@/components/load-failure'
import { CardFooter } from '@/components/ui/card'
import { formatPortalTime } from '@/lib/portal-time'
import styles from './command-center.module.css'
import { CommandCenterCharts } from './charts'
import { personalListeningActivity } from './command-center-data'
import { dashboardSections, type DashboardPeriod, type DashboardSection } from './dashboard-range'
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
  const failure=(error?:{code?:string;message:string}|null)=>
    <div className="px-4"><LoadFailure what={dashboardSections[section][0]} from="Overview" error={error}/></div>
  if (section==='listening-activity') {
    const {data:listening,error}=await personalListeningActivity(ctx,period)
    if (!listening) return failure(error)
    return <section className={styles.personalListening} aria-label="Listening activity">
      <CommandCenterCharts series={listening.series} breakdown={listening.breakdown}
        period="range" trend="Collection activity" distribution="Signal sentiment" unit="Signals"/>
      {listening.lastSync && <CardFooter className={styles.footer}>Last successful sync · {formatPortalTime(listening.lastSync)}</CardFooter>}
    </section>
  }
  const totals=section==='personal-totals' ? personalTotals(ctx).catch((error:Error)=>error) : null
  const mission=await (pending ?? (ctx.features.includes('tasks') ? loadMissionControl(ctx,true,false,period) : null))
  const review=mission?.data?.review
  if (section==='task-review' || section==='mission-review' || section==='work-queue') {
    if (!mission?.data || !review) return failure(mission?.error)
    const {queue,trend}=mission.data
    const names=section==='task-review' ? null : await projectNames(ctx,queue.map(task=>task.project_id))
    // The line under the heading of the Overview already counts what is overdue.
    const upcoming=names && <DueTasks title={mission.mine ? 'My next tasks' : 'Due next'} today={period.today}
      overdue={section==='mission-review' ? review.overdue : undefined}
      href={workspaceViewPath(ctx.workspace.id,'tasks')} tasks={queue.map(task=>({
        ...task,due:task.due_on,project:task.project_id ? names.get(task.project_id) ?? 'Project' : 'Client account',
      }))}/>
    if (section==='work-queue') return upcoming
    return <TaskReviewSummary mine={mission.mine} period={period.label} totals={review} trend={trend} upcoming={upcoming}/>
  }
  const metrics=await totals
  if (!metrics || metrics instanceof Error) return failure(metrics)
  const cards=[
    ...(metrics.signals!==undefined && metrics.review_queue!==undefined ? [{name:'Collected signals',value:metrics.signals,note:metrics.sources+' registered sources',icon:AudioLines,route:'signals' as const},
    {name:'Awaiting review',value:metrics.review_queue,note:metrics.negative+' negative classifications',icon:Flag,route:'signals' as const}] : []),
    ...(review ? [{name:'Open tasks',value:review.open ?? review.active+review.in_review,note:'From any month',icon:ClipboardList,route:'tasks' as const}] : []),
    ...(metrics.projects!==null ? [{name:'Projects',value:metrics.projects,note:'Work and listening projects',icon:FolderKanban,route:'projects' as const}] : []),
  ].filter(card=>canOpenWorkspaceView(card.route,ctx.role,ctx.features))
  return <DashboardTotals label="Your dashboard totals" metrics={cards.map(({route,name,...card})=>({
    ...card,title:name,href:workspaceViewPath(ctx.workspace.id,route),
  }))}/>
}
