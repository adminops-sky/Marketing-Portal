import { cache } from 'react'
import Link from 'next/link'
import { signalSentimentLabel } from '@/modules/listening/signal-sentiment'
import styles from './command-center.module.css'
import { ArrowUpRight, AudioLines, BriefcaseBusiness, ClipboardList, FolderKanban, Users } from 'lucide-react'
import { formatPortalDate, formatPortalTime } from '@/lib/portal-time'
import { commandCenterAnalytics, type CommandCenterAnalytics } from './command-center-data'
import { chartPeriodParams, type PeriodQuery } from './command-center-period'
import { DashboardRangeRegion } from './dashboard-range-region'
import { dashboardQuery, sectionParam, type DashboardPeriod, type DashboardSection } from './dashboard-range'
import { MemberProgressChart } from './member-progress-chart'
import { CommandCenterCharts } from './command-center-charts'
import type { Role } from './contracts'
import { ManagementAdvisor } from './management-advisor'
import { memberProfilePath, memberProfiles } from './member-profiles'
import { TeamPerformance } from './team-performance'
import { TaskAnalytics, analyticsFilters, currentAssignments, type AnalyticsMember } from './task-analytics'
import { workspaceViewPath } from './navigation'
import type { requireWorkspace } from './session'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
const hours = (seconds:number) => (seconds/3600).toLocaleString('en',{maximumFractionDigits:1})
const progress = (finished:number,total:number) => total ? Math.round(finished*100/total)+'%' : '—'
const scopedProfiles=cache((ctx:Context,members:CommandCenterAnalytics['members'])=>memberProfiles(ctx,members.map(member=>member.id)))

export function managerSections(ctx:Context):DashboardSection[] {
  const tasks=ctx.features.includes('tasks')
  return [
    'team-totals',
    ...(tasks ? ['member-progress','task-analytics'] as const : []),
    ...(ctx.features.includes('listening') ? ['listening-analytics'] as const : []),
    ...(tasks || ctx.features.includes('team') || ctx.features.includes('staff') ? ['team-performance'] as const : []),
    ...(ctx.features.includes('accounts') ? ['client-accounts'] as const : []),
    ...(ctx.features.includes('projects') ? ['assigned-projects'] as const : []),
    ...(tasks ? ['management-advisor'] as const : []),
  ]
}

export function ManagerOverview({ctx,query}:{ctx:Context;query:PeriodQuery}) {
  const ranges=new Map<string,ReturnType<typeof commandCenterAnalytics>>()
  return <div className={styles.dashboard}>
    {managerSections(ctx).map(section=><DashboardRangeRegion key={section} ctx={ctx} section={section} query={query} render={period=>{
      let pending=ranges.get(chartPeriodParams(period).toString())
      if (!pending && section!=='management-advisor') {
        pending=commandCenterAnalytics(ctx,period)
        ranges.set(chartPeriodParams(period).toString(),pending)
      }
      return <ManagerSection ctx={ctx} section={section} period={period} query={query} pending={pending}/>
    }}/>)}
  </div>
}

export async function ManagerSection({ctx,section,period,query,pending}:{
  ctx:Context;section:DashboardSection;period:DashboardPeriod;query:PeriodQuery;
  pending?:ReturnType<typeof commandCenterAnalytics>
}) {
  const {id:wid}=ctx.workspace
  const periodParams=chartPeriodParams(period)
  if (section==='management-advisor') {
    const pilot=(ctx.role==='owner' || ctx.role==='admin')
      ? ctx.db.rpc('management_advisor_pilot',{wid,next_enabled:null}).then(result=>result.data) : null
    return <DashboardAdvisor key={periodParams.toString()} workspace={wid} pilot={pilot} query={Object.fromEntries(periodParams)}/>
  }
  const taskFilters=section==='task-analytics' ? analyticsFilters(query) : null
  const assignments=taskFilters ? currentAssignments(ctx,taskFilters,period) : null
  const analytics=await (pending ?? commandCenterAnalytics(ctx,period))
  if (!analytics) return <p className="p-4" role="alert">This section could not load. Apply the range again to retry.</p>
  const {members,tasks,projects,accounts,listening}=analytics
  const hasTime=ctx.features.includes('time')
  const profiles=['member-progress','task-analytics','team-performance'].includes(section) ? await scopedProfiles(ctx,members).catch(()=>null) : null
  function roleLabel(member:CommandCenterAnalytics['members'][number]) {
    const profile=profiles?.get(member.id)
    if (profile?.member_role==='super_admin') return 'Super Admin'
    return profile?.custom_role_name ?? ctx.roleNames[member.role as Role] ?? member.role
  }
  const chartMembers:AnalyticsMember[]=members.map(member=>({
    id:member.id,name:member.name,title:member.jobTitle || roleLabel(member),progress:member.progress,
    href:workspaceViewPath(wid,'tasks')+'?'+new URLSearchParams({person:member.id}),
  }))
  if (taskFilters) return <TaskAnalytics members={chartMembers} assignments={assignments} filters={taskFilters}
    params={dashboardQuery(query)} showTime={hasTime} today={period.today}/>
  switch (section) {
    case 'team-totals': {
      const showTeam=tasks || ctx.features.includes('team') || ctx.features.includes('staff')
      const metrics=[
        ...(showTeam ? [{title:'Team members',value:members.length,note:'In your reporting scope',icon:Users,id:'team-performance'}] : []),
        ...(tasks ? [{title:'Open tasks',value:tasks.active+tasks.review,note:tasks.review+' in review · '+tasks.overdue+' overdue',icon:ClipboardList,id:'task-analytics'}] : []),
        ...(accounts ? [{title:'Client accounts',value:accounts.length,note:accounts.filter(account=>account.seconds || account.assigned).length+' with activity',icon:BriefcaseBusiness,id:'client-accounts'}] : []),
        ...(projects ? [{title:'Projects',value:projects.length,note:projects.filter(project=>project.assigned).length+' with tasks',icon:FolderKanban,id:'assigned-projects'}] : []),
        ...(listening ? [{title:'Signals',value:listening.signals,note:period.label,icon:AudioLines,id:'listening-analytics'}] : []),
      ]
      return metrics.length ? <section className="metrics command-center-metrics" aria-label="Team totals">
        {metrics.map(({title,value,note,icon:Icon,id})=><Link className="metric" href={'#'+id} key={id} prefetch={false}>
          <div className="metric-top"><span className="metric-icon"><Icon size={18} aria-hidden="true"/></span><ArrowUpRight size={16} aria-hidden="true"/></div>
          <p>{title}</p><strong>{value.toLocaleString('en')}</strong><small>{note}</small>
        </Link>)}
      </section> : <p className="p-4">No dashboard totals are visible in this scope.</p>
    }
    case 'member-progress':
      return <MemberProgressChart key={periodParams.toString()} period={period.unit} label={period.label} members={chartMembers}/>
    case 'listening-analytics':
      return listening ? <ListeningAnalytics listening={listening} period={period}
        sentiments={ctx.db.rpc('signal_sentiment_catalog',{wid}).then(result=>result.data)}/> : <p className="p-4">No listening analytics are visible.</p>
    case 'team-performance':
      return <TeamPerformance members={members.map(member=>({
        ...member,profile:memberProfilePath(wid,member.id,'overview'),role:roleLabel(member),
        tasks:'?'+new URLSearchParams({...Object.fromEntries(dashboardQuery(query)),
          [sectionParam('task-analytics')]:typeof query[sectionParam('team-performance')]==='string'
            ? String(query[sectionParam('team-performance')]) : 'default',
          assignee:member.id,status:'all'})+'#task-analytics',
      }))} showTime={hasTime} showTasks={Boolean(tasks)} period={period.label} hoursHref={workspaceViewPath(wid,'time')+'#working-hours'}/>
    case 'client-accounts':
      return <section className="panel overflow-x-auto" id="client-accounts"><header className="panel-header"><h2>Client accounts</h2></header>
        {accounts?.length ? <table><thead><tr><th>Client</th><th>Assignees</th>{tasks && <th>Finished / assigned</th>}{hasTime && <th>Hours</th>}</tr></thead>
          <tbody>{accounts.map(account=><tr key={account.id}><th scope="row">{account.name}<small className="block font-normal">Created {formatPortalDate(account.created_at)}</small></th><td>{account.people}</td>{tasks && <td>{account.finished} / {account.assigned}</td>}{hasTime && <td>{hours(account.seconds)}</td>}</tr>)}</tbody>
        </table> : <p className="px-5 pb-5 text-sm">No client accounts are assigned.</p>}</section>
    case 'assigned-projects':
      return <section className="panel overflow-x-auto" id="assigned-projects"><header className="panel-header"><h2>Assigned projects</h2></header>
        {projects?.length ? <table><thead><tr><th>Project</th>{tasks && <><th>Finished</th><th>Progress</th></>}</tr></thead>
          <tbody>{projects.map(project=><tr key={project.id}><th scope="row">{project.name}<small className="block font-normal">Created {formatPortalDate(project.created_at)}</small></th>{tasks && <><td>{project.finished} / {project.assigned}</td><td>{progress(project.finished,project.assigned)}</td></>}</tr>)}</tbody>
        </table> : <p className="px-5 pb-5 text-sm">No projects have team assignments.</p>}</section>
    default: return null
  }
}

async function ListeningAnalytics({listening,period,sentiments}: {
  listening:NonNullable<CommandCenterAnalytics['listening']>
  period:DashboardPeriod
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
