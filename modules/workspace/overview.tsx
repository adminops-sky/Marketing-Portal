import { DashboardRangeRegion } from './dashboard-range-region'
import { type DashboardPeriod, type DashboardSection } from './dashboard-range'
import { personalListeningActivity } from './command-center-data'
import { CommandCenterCharts } from './command-center-charts'
import { chartPeriodParams, type PeriodQuery } from './command-center-period'
import { loadMissionControl } from './mission-control-data'
import { TaskReviewSummary } from './task-review-summary'
import { ManagerOverview } from './manager-overview'
import { formatPortalDate, formatPortalTime } from '@/lib/portal-time'
import { buttonVariants } from '@/components/ui/button'
import Link from 'next/link'
import { ArrowUpRight, AudioLines, ClipboardList, Flag, FolderKanban, Plug } from 'lucide-react'
import { PageHeading } from '@/components/page-heading'
import { Empty } from '@/components/fields'
import { overview, projects } from './data'
import { requireWorkspace } from './session'
import { sourceAdmins, taskOperators, taskStates } from './contracts'
import { canOpenWorkspaceView, workspaceViewPath } from './navigation'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

const shortDay = (day: string) => formatPortalDate(day,true)

export function personalSections(ctx:Context):DashboardSection[] {
  const tasks=ctx.features.includes('tasks')
  return ['personal-totals',...(ctx.listening ? ['listening-activity'] as const : []),
    ...(tasks ? ['work-queue','task-review'] as const : [])]
}

export function Overview({ctx,query={}}:{ctx:Context;query?:PeriodQuery}) {
  if (taskOperators.includes(ctx.role)) return <><OverviewHeading ctx={ctx} management/><ManagerOverview ctx={ctx} query={query}/></>
  const mission=new Map<string,ReturnType<typeof loadMissionControl>>()
  return <>
    <OverviewHeading ctx={ctx}/>
    <div className="grid gap-4">{personalSections(ctx).map(section=><DashboardRangeRegion key={section} ctx={ctx} section={section} query={query} render={period=>{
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
  const mission=await (pending ?? (ctx.features.includes('tasks') ? loadMissionControl(ctx,true,false,period) : null))
  const review=mission?.data?.review
  if (section==='task-review' || section==='mission-review') {
    return <TaskReviewSummary mine={mission?.mine ?? false} period={period.label} totals={review ?? null} trend={mission?.data?.trend ?? []}/>
  }
  if (section==='work-queue') {
    const names=new Map((ctx.features.includes('projects') ? await projects(ctx).catch(()=>[]) : []).map(project=>[project.id,project.name]))
    const queue=mission?.data?.queue ?? []
    return <section className="panel task-queue">
      <header className="panel-header"><div><h2>{mission?.mine ? 'My work queue' : 'Work queue'}</h2><p>Open tasks, earliest due first</p></div>
        <Link href={workspaceViewPath(ctx.workspace.id,'tasks')} className="quiet-link" aria-label="View all tasks"><ArrowUpRight size={18}/></Link></header>
      {!mission?.data ? <Empty title="Work queue could not load">Apply the range again to retry.</Empty>
        : queue.length ? <ul className="queue-list">{queue.map(task=><li key={task.id}><span className={'status-dot '+task.priority}/>
          <Link href={workspaceViewPath(ctx.workspace.id,'tasks')+'?task='+task.id}><strong>{task.title}</strong>
            <small>{task.project_id ? names.get(task.project_id) ?? 'Project' : 'Client account'} · {taskStates[task.status]}</small></Link>
          {task.due_on && <time dateTime={task.due_on}>{shortDay(task.due_on)}</time>}
        </li>)}</ul> : <Empty title="No open tasks">No open assignments match this date range.</Empty>}
    </section>
  }
  const metrics=await overview(ctx).catch(()=>null)
  if (!metrics) return <Empty title="Dashboard totals could not load">Apply the range again to retry.</Empty>
  const cards=[
    {name:'Collected signals',value:metrics.signals,note:metrics.sources+' registered sources',icon:AudioLines,route:'signals' as const},
    {name:'Awaiting review',value:metrics.review_queue,note:metrics.negative+' negative classifications',icon:Flag,route:'signals' as const},
    ...(review ? [{name:'Open tasks',value:review.active+review.in_review,note:review.in_review+' in review',icon:ClipboardList,route:'tasks' as const}] : []),
    {name:'Projects',value:metrics.projects,note:'Work and listening projects',icon:FolderKanban,route:'projects' as const},
  ].filter(card=>canOpenWorkspaceView(card.route,ctx.role,ctx.features))
  return cards.length ? <section className="metrics command-center-metrics" aria-label="Your dashboard totals">
    {cards.map(({name,value,note,icon:Icon,route})=><Link className="metric" href={workspaceViewPath(ctx.workspace.id,route)} key={name}>
      <div className="metric-top"><span className="metric-icon"><Icon size={18} aria-hidden="true"/></span><ArrowUpRight size={16} aria-hidden="true"/></div>
      <p>{name}</p><strong>{value.toLocaleString('en')}</strong><small>{note}</small>
    </Link>)}
  </section> : <p className="p-4">No totals are visible in this workspace.</p>
}

function OverviewHeading({ ctx, management=false }: {ctx:Context; management?:boolean}) {
  return <PageHeading title="Command center" description={management ? 'Track assignments, working hours and listening activity for your team.' : 'Review listening activity and see what’s moving across your workspace.'}
      action={<div className="overview-actions">
        {sourceAdmins.includes(ctx.role) && ctx.features.includes('integrations') && ctx.features.includes('portfolio') &&
          <Link href={workspaceViewPath(ctx.workspace.id,'integrations')+'#meta'} className={buttonVariants({variant:'outline',size:'lg'})}><Plug size={16} aria-hidden="true"/>Meta API</Link>}
        {ctx.features.includes('tasks') && (ctx.features.includes('projects') || ctx.features.includes('accounts')) && ctx.sectionLevels.tasks!=='view' && taskOperators.includes(ctx.role) &&
          <Link href={workspaceViewPath(ctx.workspace.id,'tasks')+'?create=1#new-task'} className={buttonVariants({size:'lg'})}>New task <ArrowUpRight size={16} aria-hidden="true"/></Link>}
      </div>} />
}
