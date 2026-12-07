import { Suspense } from 'react'
import Link from 'next/link'
import { signalSentimentLabel } from '@/modules/listening/signal-sentiment'
import styles from './command-center.module.css'
import { ArrowUpRight, AudioLines, BriefcaseBusiness, ClipboardList, FolderKanban, Users } from 'lucide-react'
import { formatPortalTime } from '@/lib/portal-time'
import { commandCenterAnalytics, type CommandCenterAnalytics } from './command-center-data'
import { chartPeriod, chartPeriodParams, type PeriodQuery } from './command-center-period'
import { ChartPeriodFilter } from './command-center-period-filter'
import { MemberProgressChart } from './member-progress-chart'
import { CommandCenterCharts } from './command-center-charts'
import type { Role } from './contracts'
import { ManagementAdvisor } from './management-advisor'
import { memberProfilePath } from './member-profiles'
import { TeamPerformance } from './team-performance'
import { TaskAnalytics, analyticsFilters, currentAssignments, sampleAssignments, type AnalyticsMember } from './task-analytics'
import { dashboardSample } from './dashboard-sample'
import { managementEvidence } from './management-evidence'
import { buttonVariants } from '@/components/ui/button'
import { canOpenWorkspaceView, workspaceViewPath } from './navigation'
import type { requireWorkspace } from './session'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
const hours = (seconds:number) => (seconds/3600).toLocaleString('en',{maximumFractionDigits:1})
const progress = (finished:number,total:number) => total ? Math.round(finished*100/total)+'%' : '—'

export async function ManagerOverview({ctx,query}:{ctx:Context;query:PeriodQuery}) {
  const period = chartPeriod(query)
  const filters = analyticsFilters(query)
  const preservedFilters = {
    ...(filters.person ? {assignee:filters.person} : {}),
    ...(filters.stage!=='open' ? {status:filters.stage} : {}),
    ...(filters.page>1 ? {taskPage:String(filters.page)} : {}),
  }
  const {id:wid} = ctx.workspace
  const sample = query.sample==='1' ? dashboardSample(period) : null
  const periodParams = chartPeriodParams(period)
  const periodKey = periodParams.toString()
  const sampleParams = new URLSearchParams(periodParams)
  sampleParams.set('sample','1')
  const realHref = '?'+periodParams.toString()
  const previewHref = '?'+sampleParams.toString()
  const assignments = sample
    ? Promise.resolve(sampleAssignments(sample.rows,filters))
    : ctx.features.includes('tasks') ? currentAssignments(ctx,filters) : null
  const sentiments = !sample && ctx.features.includes('listening')
    ? ctx.db.rpc('signal_sentiment_catalog',{wid}).then(result=>result.data)
    : null
  const advisorPilot = !sample && (ctx.role==='owner' || ctx.role==='admin') && ctx.features.includes('tasks')
    ? ctx.db.rpc('management_advisor_pilot',{wid,next_enabled:null}).then(result=>result.data)
    : null
  const analytics = sample?.analytics ?? await commandCenterAnalytics(ctx,period)
  if (!analytics) return <section className="panel" aria-labelledby="analytics-unavailable">
    <header className="panel-header flex-wrap items-center"><div>
      <h2 id="analytics-unavailable">{period.unit==='range' ? 'Activity range could not load' : 'Team analytics could not load'}</h2>
      <p>{period.unit==='range' ? 'Try another range or return to the monthly dashboard.' : 'Reload the dashboard to try again.'}</p>
    </div>
      <div className="flex flex-wrap gap-2">
        <a className={buttonVariants({variant:'outline'})} href={realHref}>Reload dashboard</a>
        {period.unit==='range' && <Link className={buttonVariants({variant:'outline'})} href="?period=month">Open monthly dashboard</Link>}
        <Link className={buttonVariants({variant:'ghost'})} href={previewHref}>View sample dashboard</Link>
      </div>
    </header>
    {period.unit==='range' && <div className="px-4 pb-4">
      <ChartPeriodFilter key={periodKey} {...period} preserved={preservedFilters}/>
    </div>}
  </section>
  const {members,tasks,projects,accounts,listening} = analytics
  const hasTime = Boolean(sample) || ctx.features.includes('time')
  const showTeam = tasks || ctx.features.includes('team') || ctx.features.includes('staff')
  const chartMembers:AnalyticsMember[] = members.map(member=>({
    id:member.id,name:member.name,title:member.jobTitle || ctx.roleNames[member.role as Role] || member.role,progress:member.progress,
    href:sample ? undefined : workspaceViewPath(wid,'tasks') + '?' + new URLSearchParams({person:member.id}),
  }))
  const taskPath = workspaceViewPath(wid,'tasks')
  const metrics = [
    ...(showTeam ? [{title:'Team members',value:members.length,note:'In your reporting scope',icon:Users,id:'team-performance'}] : []),
    ...(tasks ? [{title:'Open tasks',value:tasks.active+tasks.review,note:tasks.overdue+' overdue',icon:ClipboardList,id:'task-analytics'}] : []),
    ...(accounts ? [{title:'Client accounts',value:accounts.length,note:'Assigned to your team',icon:BriefcaseBusiness,id:'client-accounts'}] : []),
    ...(projects ? [{title:'Projects',value:projects.length,note:'With team assignments',icon:FolderKanban,id:'assigned-projects'}] : []),
    ...(listening ? [{title:'Signals',value:listening.signals,note:period.label,icon:AudioLines,id:'listening-analytics'}] : []),
  ]
  return <div className={styles.dashboard}>
    <div className={'panel '+styles.dashboardSource}>
      <div><strong>{sample ? 'Sample workspace' : 'Workspace data'}</strong>
        {sample && <p>Fictional data across all dashboard sections.</p>}</div>
      <nav aria-label="Dashboard data source" className={styles.sourceLinks}>
        {sample && canOpenWorkspaceView('operations',ctx.role,ctx.features) &&
          <Link className={buttonVariants({variant:'ghost'})} href={workspaceViewPath(wid,'operations')+'?'+sampleParams.toString()}>
            Sample Mission Control <ArrowUpRight size={14} aria-hidden="true"/>
          </Link>}
        <Link className={buttonVariants({variant:'outline'})} href={sample ? realHref : previewHref}>
          {sample ? 'Back to workspace data' : 'View sample dashboard'}
        </Link>
      </nav>
    </div>
    {metrics.length>0 && <section className="metrics command-center-metrics" aria-label="Team totals">{metrics.map(({title,value,note,icon:Icon,id})=>
      <a className="metric" href={'#'+id} key={id}><div className="metric-top"><span className="metric-icon"><Icon size={18} aria-hidden="true"/></span><ArrowUpRight size={16} aria-hidden="true"/></div>
        <p>{title}</p><strong>{value.toLocaleString('en')}</strong><small>{note}</small></a>)}</section>}
    {(tasks || listening) && <section className={'panel '+styles.chartToolbar} aria-labelledby="chart-period-title">
      <div className={styles.chartHeading}>
        <div><h2 id="chart-period-title">Activity charts</h2><p>{period.label} · Cairo time</p></div>
      </div>
      <ChartPeriodFilter key={periodKey} {...period} sample={Boolean(sample)} preserved={preservedFilters}/>
    </section>}
    {tasks && <MemberProgressChart key={wid+periodKey+Boolean(sample)}
      period={period.unit} label={period.label} members={chartMembers}/>}
    {tasks && <Suspense fallback={<section id="task-analytics" className="panel" aria-busy="true">
      <header className="panel-header"><h2>Task analytics</h2></header>
      <p className="px-5 pb-5 text-sm" role="status">Loading assignments…</p>
    </section>}>
      <TaskAnalytics members={chartMembers} assignments={assignments} filters={filters}
        params={sample ? sampleParams : periodParams} showTime={hasTime} today={period.today}/>
    </Suspense>}
    {listening && <Suspense fallback={<section id="listening-analytics" className="panel" aria-busy="true">
      <header className="panel-header"><h2>Social listening analytics</h2></header>
    </section>}>
      <ListeningAnalytics listening={listening} period={period} sentiments={sentiments}/>
    </Suspense>}
    {showTeam && <TeamPerformance members={members.map(member=>({
      ...member,
      profile:sample ? undefined : memberProfilePath(wid,member.id,'overview'),
      role:ctx.roleNames[member.role as Role] ?? member.role,
      tasks:sample ? previewHref+'&assignee='+member.id+'&status=all#task-analytics'
        : taskPath + '?' + new URLSearchParams({person:member.id}),
    }))} showTime={hasTime} showTasks={Boolean(tasks)}/>}
    {(accounts || projects) && <div className={styles.summaries}>
      {accounts && <section className="panel" id="client-accounts"><header className="panel-header"><div><h2>Client accounts</h2><p>Active clients assigned to your team</p></div></header>
        {accounts.length ? <table><thead><tr><th>Client</th><th>Assignees</th>{hasTime && <th>Hours this month</th>}</tr></thead>
          <tbody>{accounts.map(account=><tr key={account.id}><th scope="row">{account.name}</th><td>{account.people}</td>{hasTime && <td>{hours(account.seconds)}</td>}</tr>)}</tbody>
        </table> : <p className="px-5 pb-5 text-sm">No client accounts are assigned.</p>}</section>}
      {projects && <section className="panel" id="assigned-projects"><header className="panel-header"><div><h2>Assigned projects</h2><p>Projects with tasks assigned to your team</p></div></header>
        {projects.length ? <table><thead><tr><th>Project</th>{tasks && <><th>Finished</th><th>Progress</th></>}</tr></thead>
          <tbody>{projects.map(project=><tr key={project.id}><th scope="row">{project.name}</th>{tasks && <><td>{project.finished} / {project.assigned}</td>
            <td>{progress(project.finished,project.assigned)}</td></>}</tr>)}</tbody></table> : <p className="px-5 pb-5 text-sm">No projects have team assignments.</p>}</section>}
    </div>}
    <Suspense fallback={null}>
      <DashboardAdvisor workspace={wid} pilot={advisorPilot} sample={sample ? managementEvidence(analytics).slice(0,3).map(
        ({subject,measure,suggestedAction})=>({subject,measure,action:suggestedAction}),
      ) : undefined}/>
    </Suspense>
  </div>
}

async function ListeningAnalytics({listening,period,sentiments}: {
  listening:NonNullable<CommandCenterAnalytics['listening']>
  period:ReturnType<typeof chartPeriod>
  sentiments:PromiseLike<{code:string; name:string}[] | null> | null
}) {
  const names = new Map((await sentiments)?.map(item=>[item.code,item.name]))
  return <section className="panel" id="listening-analytics"><header className="panel-header"><div><h2>Social listening analytics</h2>
    <p>{listening.signals} signals in {period.label} · {listening.pending} awaiting review · {listening.sources} assigned sources</p></div></header>
    <CommandCenterCharts series={listening.series} breakdown={listening.breakdown.map(item=>({...item,
      label:signalSentimentLabel(item.label,names),
    }))} period={period.unit} trend={"Signals collected · "+period.label} distribution="Signal sentiment in this period" unit="Signals"/>
    {listening.lastSync && <footer className="panel-footer">Last successful sync · {formatPortalTime(listening.lastSync)}</footer>}</section>
}

type AdvisorProps = Parameters<typeof ManagementAdvisor>[0]

async function DashboardAdvisor({pilot,...props}: Omit<AdvisorProps,'pilot'> & {
  pilot:PromiseLike<AdvisorProps['pilot'] | null> | null
}) {
  return <ManagementAdvisor {...props} pilot={await pilot ?? undefined}/>
}
