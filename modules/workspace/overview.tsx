import { ChartPeriodFilter } from './command-center-period-filter'
import { chartPeriod, chartPeriodParams, type PeriodQuery } from './command-center-period'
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

export async function Overview({ ctx, query = {} }: {ctx: Context; query?: PeriodQuery}) {
  if (taskOperators.includes(ctx.role)) return <><OverviewHeading ctx={ctx} management/><ManagerOverview ctx={ctx} query={query}/></>
  const period = chartPeriod(query)
  const hasTasks = ctx.features.includes('tasks')
  const hasProjects = ctx.features.includes('projects')
  const [metrics, projectRows, mission] = await Promise.all([
    overview(ctx), hasProjects ? projects(ctx) : [],
    hasTasks ? loadMissionControl(ctx,true,false,period) : null,
  ])
  const queue = mission?.data?.queue ?? []
  const review = mission?.data?.review
  const names = new Map(projectRows.map(project => [project.id, project.name]))
  const max = Math.max(1, ...metrics.series.map(point=>point.total))
  const total = metrics.series.reduce((sum, point) => sum + point.total, 0)
  const cards = [
    { name:'Collected signals', value:metrics.signals, note:metrics.sources + ' registered sources', icon:AudioLines, route:'signals' as const },
    { name:'Awaiting review', value:metrics.review_queue, note:metrics.negative + ' negative classifications', icon:Flag, route:'signals' as const },
    ...(review ? [{ name:'Open tasks', value:review.active+review.in_review, note:review.in_review+' in review', icon:ClipboardList, route:'tasks' as const }] : []),
    { name:'Projects', value:metrics.projects, note:'Work and listening projects', icon:FolderKanban, route:'projects' as const },
  ].filter(card => canOpenWorkspaceView(card.route,ctx.role,ctx.features))
  return <>
    <OverviewHeading ctx={ctx}/>
    {hasTasks && <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <strong className="text-sm">Tasks created in {period.label} · Cairo time</strong>
      <ChartPeriodFilter key={chartPeriodParams(period).toString()} {...period} preserved={{}}/>
    </div>}
    {cards.length > 0 && <section className="metrics command-center-metrics" aria-label="Your dashboard totals">
      {cards.map(({ name,value,note,icon:Icon,route }) =>
        <Link className="metric" href={workspaceViewPath(ctx.workspace.id,route)} key={name}>
          <div className="metric-top"><span className="metric-icon"><Icon size={18} aria-hidden="true"/></span><ArrowUpRight size={16} aria-hidden="true"/></div>
          <p>{name}</p><strong>{value.toLocaleString('en')}</strong><small>{note}</small>
        </Link>)}
    </section>}
    {(ctx.listening || hasTasks) && <div className={ctx.listening && hasTasks?'overview-grid':'overview-grid work-only'}>
      {ctx.listening && <section className="panel chart">
        <header className="panel-header"><div><h2>Listening activity</h2><p>Signals by collection date</p></div><span className="badge">Last 7 days</span></header>
        <p className="chart-total"><strong>{total.toLocaleString('en')}</strong> collected</p>
        <div className="chart-bars" role="img" aria-label={metrics.series.map(point=>shortDay(point.day)+': '+point.total).join(', ')}>
          {metrics.series.map(({ day,total: count }) =>
            <div key={day} className="chart-slot"><div className="chart-track"><span title={count+' signals'} style={{height: count > 0 ? Math.max(3, count/max*100)+'%' : '2px'}} /></div><small>{shortDay(day)}</small></div>)}
        </div>
        <footer className="panel-footer"><span className="legend-dot" />{metrics.last_sync ? <>Last successful sync · <time dateTime={metrics.last_sync}>{formatPortalTime(metrics.last_sync)}</time></> : total ? 'Last successful provider sync unavailable' : 'Waiting for collected evidence'}</footer>
      </section>}
      {hasTasks && <section className="panel task-queue">
        <header className="panel-header"><div><h2>{mission?.mine ? 'My work queue' : 'Work queue'}</h2><p>Open tasks, earliest due first</p></div><Link href={workspaceViewPath(ctx.workspace.id,'tasks')} className="quiet-link" aria-label="View all tasks"><ArrowUpRight size={18}/></Link></header>
        {!mission?.data ? <Empty title="Work queue could not load">Refresh the page to try again.</Empty> : queue.length ? <ul className="queue-list">{queue.map(task => <li key={task.id}><span className={'status-dot '+task.priority} />
          <Link href={workspaceViewPath(ctx.workspace.id,'tasks')+'#task-'+task.id}><strong>{task.title}</strong><small>{task.project_id ? names.get(task.project_id) ?? 'Project' : 'Client account'} · {taskStates[task.status]}</small></Link>
          {task.due_on ? <time dateTime={task.due_on}>{shortDay(task.due_on)}</time> : null}
        </li>)}</ul> : <Empty title="No open tasks">{mission?.mine ? 'You have no open assignments.' : 'No open tasks are visible.'}</Empty>}
      </section>}
    </div>}
    {mission && <div className="mt-4">
      <TaskReviewSummary mine={mission.mine} period={period.label} totals={review ?? null} trend={mission.data?.trend ?? []}/>
    </div>}
  </>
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
