import Link from 'next/link'
import { DashboardTotals, DueTasks } from './dashboard-summary'
import { AudioLines, ClipboardList, Flag, FolderKanban } from 'lucide-react'
import { LoadFailure } from '@/components/load-failure'
import { CardFooter } from '@/components/ui/card'
import { formatPortalTime, portalWallTime } from '@/lib/portal-time'
import styles from './command-center.module.css'
import { CommandCenterCharts } from './charts'
import { personalListeningActivity } from './command-center-data'
import { closedTasks } from './contracts'
import { dashboardSections, type DashboardPeriod, type DashboardSection } from './dashboard-range'
import { personalTotals, projectNames } from './data'
import { loadMissionControl } from './mission-control-data'
import { canOpenWorkspaceView, workspaceViewPath } from './navigation'
import type { requireWorkspace } from './session'
import { TaskReviewSummary } from './task-review-summary'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

export function personalSections(ctx:Context):DashboardSection[] {
  const tasks=ctx.features.includes('tasks')
  const sections:DashboardSection[]=tasks ? ['work-queue','task-review','personal-totals'] : ['personal-totals']
  if (ctx.listening) {
    if (tasks) sections.push('listening-activity')
    else sections.unshift('listening-activity')
  }
  return sections
}

/** One line for Today, and nothing when no task of this person is late or due. */
export async function OwnTasksDue({ctx}:{ctx:Context}) {
  if (!ctx.features.includes('tasks')) return null
  const {count,error}=await ctx.db.from('tasks').select('id',{count:'exact',head:true}).eq('workspace_id',ctx.workspace.id).eq('assignee',ctx.user)
    .lte('due_on',portalWallTime(new Date()).day).not('status','in','('+closedTasks+')')
  if (error) console.warn('Own due tasks unavailable',{code:error.code})
  return !!count && <Link className="font-semibold underline underline-offset-4" href={workspaceViewPath(ctx.workspace.id,'tasks')+'?mine=1&state=open'}>
    {count} of your tasks {count===1 ? 'is' : 'are'} late or due today</Link>
}

export async function PersonalSection({ctx,section,period,pending,mine}:{
  ctx:Context;section:DashboardSection;period:DashboardPeriod;pending?:ReturnType<typeof loadMissionControl>
  /** Only this person's own tasks, also for someone who sees those of others. */
  mine?:boolean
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
  const mission=await (pending ?? (ctx.features.includes('tasks') ? loadMissionControl(ctx,true,false,period,mine) : null))
  const review=mission?.data?.review
  if (section==='task-review' || section==='mission-review' || section==='work-queue') {
    if (!mission?.data || !review) return failure(mission?.error)
    const {queue,trend}=mission.data
    const names=section==='task-review' ? null : await projectNames(ctx,queue.map(task=>task.project_id))
    // The line under the heading of the Overview already counts what is overdue.
    const upcoming=names && <DueTasks mine={mission.mine} today={period.today}
      overdue={section==='mission-review' ? review.overdue : undefined}
      href={workspaceViewPath(ctx.workspace.id,'tasks')} tasks={queue.map(task=>({
        ...task,due:task.due_on,time:task.due_time,
        project:task.project_id ? names.get(task.project_id) ?? 'Project' : task.client_account_id && 'Client',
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
    ...card,title:name,href:workspaceViewPath(ctx.workspace.id,route)+(route==='tasks' ? '?state=open'+(mission?.mine ? '&mine=1' : '') : ''),
  }))}/>
}
