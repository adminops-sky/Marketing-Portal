import { FixedTable } from '@/components/data-table'
import { cache } from 'react'
import { DashboardTotals, DueTasks } from './dashboard-summary'
import styles from './command-center.module.css'
import { signalSentimentLabel } from '@/modules/listening/signal-sentiment'
import { AudioLines, BriefcaseBusiness, ClipboardList, FolderKanban, Users } from 'lucide-react'
import { formatPortalDate, formatPortalTime } from '@/lib/portal-time'
import { commandCenterAnalytics, type CommandCenterAnalytics } from './command-center-data'
import { chartPeriodParams, type PeriodQuery } from './command-center-period'
import { dashboardQuery, sectionParam, type DashboardPeriod, type DashboardSection } from './dashboard-range'
import { CommandCenterCharts, MemberProgressChart, TaskProgressBars } from './charts'
import type { Role } from './contracts'
import { ManagementAdvisor } from './management-advisor'
import { memberProfilePath, memberProfiles } from './member-profiles'
import { TeamPerformance } from './team-performance'
import { PersonPhotos } from './person'
import { workspaceAvatarPhotos } from './workspace-avatar-photos'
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
    ...(tasks ? ['member-progress'] as const : []),
    'team-totals',
    ...(tasks || ctx.features.includes('team') || ctx.features.includes('staff') ? ['team-performance'] as const : []),
    ...(tasks ? ['task-analytics'] as const : []),
    ...(tasks ? ['management-advisor'] as const : []),
    ...(ctx.features.includes('accounts') ? ['client-accounts'] as const : []),
    ...(ctx.features.includes('projects') ? ['assigned-projects'] as const : []),
    ...(ctx.features.includes('listening') ? ['listening-analytics'] as const : []),
  ]
}

function TaskProgress({rows,label}:{rows:{name:string;assigned:number;finished:number}[];label:string}) {
  const ranked=rows.filter(row=>row.assigned>0).sort((a,b)=>b.assigned-a.assigned)
  if (!ranked.length) return null
  const data=ranked.slice(0,6).map(({name,assigned,finished})=>({name,finished,remaining:assigned-finished}))
  return <TaskProgressBars label={label} data={data} limited={ranked.length>data.length}/>
}

export async function ManagerSection({ctx,section,period,query,pending}:{
  ctx:Context;section:DashboardSection;period:DashboardPeriod;query:PeriodQuery;
  pending?:ReturnType<typeof commandCenterAnalytics>
}) {
  const {id:wid}=ctx.workspace
  const periodParams=chartPeriodParams(period)
  if (section==='management-advisor') {
    const canConfigure=(ctx.role==='owner' || ctx.role==='admin') && ctx.sectionLevels.tasks==='full'
    return <ManagementAdvisor key={periodParams.toString()} workspace={wid} canConfigure={canConfigure} query={Object.fromEntries(periodParams)}/>
  }
  const taskFilters=section==='task-analytics' ? analyticsFilters(query) : null
  const assignments=taskFilters ? currentAssignments(ctx,taskFilters,period) : null
  const analytics=await (pending ?? commandCenterAnalytics(ctx,period))
  if (!analytics) return <p className="p-4" role="alert">This section could not load. Apply the range again to retry.</p>
  const {members,tasks,projects,accounts,listening}=analytics
  const hasTime=ctx.features.includes('time')
  const needsRoles=section==='team-performance' ||
    ((taskFilters || section==='member-progress') && members.some(member=>!member.jobTitle))
  const profiles=needsRoles ? await scopedProfiles(ctx,members).catch(()=>null) : null
  function roleLabel(member:CommandCenterAnalytics['members'][number]) {
    const profile=profiles?.get(member.id)
    if (profile?.member_role==='super_admin') return 'Super Admin'
    return profile?.custom_role_name ?? ctx.roleNames[member.role as Role] ?? member.role
  }
  const chartMembers:AnalyticsMember[]=taskFilters || section==='member-progress' ? members.map(member=>({
    id:member.id,name:member.name,title:member.jobTitle || roleLabel(member),progress:member.progress,
    href:workspaceViewPath(wid,'tasks')+'?'+new URLSearchParams({person:member.id}),
  })) : []
  if (taskFilters) return <TaskAnalytics members={chartMembers} assignments={assignments} filters={taskFilters}
    showTime={hasTime} today={period.today}/>
  switch (section) {
    case 'team-totals': {
      const showTeam=tasks || ctx.features.includes('team') || ctx.features.includes('staff')
      const metrics=[
        ...(tasks ? [{title:'Open tasks',value:tasks.active+tasks.review,note:tasks.review+' in review · '+tasks.overdue+' overdue',icon:ClipboardList,href:workspaceViewPath(wid,'tasks')}] : []),
        ...(showTeam ? [{title:'Team members',value:members.length,note:'In your reporting scope',icon:Users,href:'#dashboard-team-performance'}] : []),
        ...(accounts ? [{title:'Client accounts',value:accounts.length,note:accounts.filter(account=>account.seconds || account.assigned).length+' with activity',icon:BriefcaseBusiness,href:'#dashboard-client-accounts'}] : []),
        ...(projects ? [{title:'Projects',value:projects.length,note:projects.filter(project=>project.assigned).length+' with tasks',icon:FolderKanban,href:'#dashboard-assigned-projects'}] : []),
        ...(listening ? [{title:'Signals',value:listening.signals,note:period.label,icon:AudioLines,href:'#dashboard-listening-analytics'}] : []),
      ]
      return <DashboardTotals label="Team totals" metrics={metrics}/>
    }
    case 'member-progress':
      return <div className={styles.activity}>
        <MemberProgressChart key={periodParams.toString()} period={period.unit} members={chartMembers}/>
        {tasks && <DueTasks title="Due next" tasks={tasks.queue} overdue={tasks.overdue} today={period.today} href={workspaceViewPath(wid,'tasks')}/>}
      </div>
    case 'listening-analytics':
      return listening ? <ListeningAnalytics listening={listening} period={period}
        sentiments={listening.breakdown.length ? ctx.db.rpc('signal_sentiment_catalog',{wid}).then(result=>result.data) : null}/> : <p className="p-4">No listening analytics are visible.</p>
    case 'team-performance':
      return <PersonPhotos photos={workspaceAvatarPhotos(ctx,members.map(member=>member.id))}><TeamPerformance members={members.map(member=>({
        id:member.id,name:member.name,department:member.department,jobTitle:member.jobTitle,
        assigned:member.assigned,finished:member.finished,overdue:member.overdue,review:member.review,
        rating:member.rating,rated:member.rated,seconds:member.seconds,taskSeconds:member.taskSeconds,
        profile:memberProfilePath(wid,member.id,'overview'),role:roleLabel(member),
        tasks:'?'+new URLSearchParams({
          ...Object.fromEntries(dashboardQuery(query)),
          [sectionParam('task-analytics')]:typeof query[sectionParam('team-performance')]==='string'
            ? String(query[sectionParam('team-performance')]) : 'default',
          assignee:member.id,status:'all'})+'#task-analytics',
      }))} showTime={hasTime} showTasks={Boolean(tasks)} period={period.label} hoursHref={workspaceViewPath(wid,'time')+'?hoursPeriod=week#working-hours'}/></PersonPhotos>
    case 'client-accounts':
      return <section className="panel" id="client-accounts">
        {tasks && accounts && <TaskProgress rows={accounts} label="Client task progress"/>}
        {accounts?.length ? <FixedTable label="Client accounts"><thead><tr><th>Client</th><th>Assignees</th>{tasks && <th>Finished / assigned</th>}{hasTime && <th>Hours</th>}</tr></thead>
          <tbody>{accounts.map(account=><tr key={account.id}><th scope="row">{account.name}<small className="block font-normal">Created {formatPortalDate(account.created_at)}</small></th><td>{account.people}</td>{tasks && <td>{account.finished} / {account.assigned}</td>}{hasTime && <td>{hours(account.seconds)}</td>}</tr>)}</tbody>
        </FixedTable> : <p className="px-5 pb-5 text-sm">No client accounts are assigned.</p>}</section>
    case 'assigned-projects':
      return <section className="panel" id="assigned-projects">
        {tasks && projects && <TaskProgress rows={projects} label="Project task progress"/>}
        {projects?.length ? <FixedTable label="Assigned projects"><thead><tr><th>Project</th>{tasks && <><th>Finished</th><th>Progress</th></>}</tr></thead>
          <tbody>{projects.map(project=><tr key={project.id}><th scope="row">{project.name}<small className="block font-normal">Created {formatPortalDate(project.created_at)}</small></th>{tasks && <><td>{project.finished} / {project.assigned}</td><td>{progress(project.finished,project.assigned)}</td></>}</tr>)}</tbody>
        </FixedTable> : <p className="px-5 pb-5 text-sm">No projects have team assignments.</p>}</section>
    default: return null
  }
}

async function ListeningAnalytics({listening,period,sentiments}: {
  listening:NonNullable<CommandCenterAnalytics['listening']>
  period:DashboardPeriod
  sentiments:PromiseLike<{code:string; name:string}[] | null> | null
}) {
  const names = new Map((await sentiments)?.map(item=>[item.code,item.name]))
  return <section className="panel" id="listening-analytics"><header className="panel-header"><div>
    <p>{listening.signals} signals in {period.label} · {listening.pending} awaiting review · {listening.sources} assigned sources</p></div></header>
    <CommandCenterCharts series={listening.series} breakdown={listening.breakdown.map(item=>({...item,
      label:signalSentimentLabel(item.label,names),
    }))} period={period.unit} trend={"Signals collected · "+period.label} distribution="Signal sentiment in this period" unit="Signals"/>
    {listening.lastSync && <footer className="panel-footer">Last successful sync · {formatPortalTime(listening.lastSync)}</footer>}</section>
}
