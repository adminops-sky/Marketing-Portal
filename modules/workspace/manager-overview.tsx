import { FixedTable } from '@/components/data-table'
import { Empty } from '@/components/fields'
import { LoadFailure } from '@/components/load-failure'
import { buttonVariants } from '@/components/ui/button'
import { CardFooter } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import Link from 'next/link'
import { cache } from 'react'
import { DashboardTotals, DueTasks } from './dashboard-summary'
import styles from './command-center.module.css'
import { signalSentimentLabel } from '@/modules/listening/signal-sentiment'
import { ArrowUpRight, AudioLines, BriefcaseBusiness, ClipboardList, FolderKanban, Users } from 'lucide-react'
import { formatPortalDate, formatPortalTime } from '@/lib/portal-time'
import { commandCenterAnalytics, type CommandCenterAnalytics } from './command-center-data'
import { clientChoices } from './client-data'
import { chartPeriodParams, type PeriodQuery } from './command-center-period'
import { dashboardQuery, dashboardSections, sectionParam, type DashboardPeriod, type DashboardSection } from './dashboard-range'
import { CommandCenterCharts, MemberProgressChart } from './charts'
import type { Role } from './contracts'
import { projectNames } from './data'
import { memberProfilePath, memberProfiles } from './member-profiles'
import { TeamPerformance } from './team-performance'
import { PersonPhotos } from './person'
import { workspaceAvatarPhotos } from './workspace-avatar-photos'
import { TaskAnalytics, analyticsFilters, currentAssignments, type AnalyticsMember } from './task-analytics'
import { workspaceViewPath } from './navigation'
import type { requireWorkspace } from './session'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
const hours = (seconds:number) => (seconds/3600).toLocaleString('en',{maximumFractionDigits:1})
const scopedProfiles=cache((ctx:Context,members:CommandCenterAnalytics['members'])=>memberProfiles(ctx,members.map(member=>member.id)))

export function managerSections(ctx:Context):DashboardSection[] {
  const tasks=ctx.features.includes('tasks')
  return [
    ...(tasks ? ['member-progress'] as const : []),
    'team-totals',
    ...(tasks || ctx.features.includes('team') || ctx.features.includes('staff') ? ['team-performance'] as const : []),
    ...(tasks ? ['task-analytics'] as const : []),
    ...(ctx.features.includes('accounts') ? ['client-accounts'] as const : []),
    ...(ctx.features.includes('projects') ? ['assigned-projects'] as const : []),
    ...(ctx.features.includes('listening') ? ['listening-analytics'] as const : []),
  ]
}

function Finished({name,finished,assigned}:{name:string;finished:number;assigned:number}) {
  return <>{finished} / {assigned}{assigned>0 && <Progress className={styles.completion} max={assigned} value={finished} aria-label={name+' finished tasks'}/>}</>
}

function Name({href,children}:{href:string|false;children:string}) {
  return href ? <Link prefetch={false} href={href}><bdi>{children}</bdi></Link> : <bdi>{children}</bdi>
}

export async function ManagerSection({ctx,section,period,query,pending}:{
  ctx:Context;section:DashboardSection;period:DashboardPeriod;query:PeriodQuery;
  pending?:ReturnType<typeof commandCenterAnalytics>
}) {
  const {id:wid}=ctx.workspace
  const periodParams=chartPeriodParams(period)
  const taskFilters=section==='task-analytics' ? analyticsFilters(query) : null
  const assignments=taskFilters ? currentAssignments(ctx,taskFilters,period) : null
  const {data:analytics,error}=await (pending ?? commandCenterAnalytics(ctx,period))
  if (!analytics) return <div className="px-4"><LoadFailure what={dashboardSections[section][0]} from="Overview" error={error}/></div>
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
    showTime={hasTime} today={period.today} tasksHref={workspaceViewPath(wid,'tasks')}/>
  switch (section) {
    case 'team-totals': {
      const showTeam=tasks || ctx.features.includes('team') || ctx.features.includes('staff')
      const metrics=[
        ...(tasks ? [{title:'Open tasks',value:tasks.active+tasks.review,note:'From any month',icon:ClipboardList,href:workspaceViewPath(wid,'tasks')}] : []),
        ...(showTeam ? [{title:'Team members',value:members.length,note:'In your reporting scope',icon:Users,href:'#dashboard-team-performance'}] : []),
        ...(accounts ? [{title:'Clients',value:accounts.length,note:accounts.filter(account=>account.seconds || account.assigned).length+' with activity',icon:BriefcaseBusiness,href:'#dashboard-client-accounts'}] : []),
        ...(projects ? [{title:'Projects',value:projects.length,note:projects.filter(project=>project.assigned).length+' with tasks',icon:FolderKanban,href:'#dashboard-assigned-projects'}] : []),
        ...(listening ? [{title:'Signals',value:listening.signals,note:period.label,icon:AudioLines,href:'#dashboard-listening-analytics'}] : []),
      ]
      return <DashboardTotals label="Team totals" metrics={metrics}/>
    }
    case 'member-progress':
      return <div className={styles.activity}>
        <MemberProgressChart key={periodParams.toString()} period={period.unit} members={chartMembers}/>
        {tasks && <DueTasks title="Due next" tasks={tasks.queue} today={period.today} href={workspaceViewPath(wid,'tasks')}/>}
      </div>
    case 'listening-analytics':
      return listening ? <ListeningAnalytics listening={listening} period={period} href={workspaceViewPath(wid,'listening')}
        sentiments={listening.breakdown.length ? ctx.db.rpc('signal_sentiment_catalog',{wid}).then(result=>result.data) : null}/> : <Empty title="No listening analytics are visible"/>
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
    case 'client-accounts': {
      // Someone can see the work of a client whose page they may not open. That name stays plain text.
      const open=new Set((accounts?.length ? await clientChoices(ctx) : []).map(client=>client.id))
      return <section id="client-accounts">
        {accounts?.length ? <FixedTable label="Clients"><thead><tr><th>Client</th><th>Assignees</th>{tasks && <th>Finished / assigned</th>}{hasTime && <th>Hours</th>}</tr></thead>
          <tbody>{accounts.map(account=><tr key={account.id}><th scope="row"><Name href={open.has(account.id) && workspaceViewPath(wid,'accounts')+'?account='+account.id}>{account.name}</Name><small className="block font-normal">Created {formatPortalDate(account.created_at)}</small></th><td>{account.people}</td>{tasks && <td><Finished {...account}/></td>}{hasTime && <td>{hours(account.seconds)}</td>}</tr>)}</tbody>
        </FixedTable> : <Empty title="No clients are assigned" action={<Link className={buttonVariants({variant:'outline',size:'lg'})} prefetch={false} href={workspaceViewPath(wid,'accounts')}>Open Clients</Link>}/>}</section>
    }
    case 'assigned-projects': {
      const open=await projectNames(ctx,projects?.map(project=>project.id) ?? [])
      return <section id="assigned-projects">
        {projects?.length ? <FixedTable label="Assigned projects"><thead><tr><th>Project</th>{tasks && <th>Finished / assigned</th>}</tr></thead>
          <tbody>{projects.map(project=><tr key={project.id}><th scope="row"><Name href={open.has(project.id) && workspaceViewPath(wid,'projects')+'?project='+project.id}>{project.name}</Name><small className="block font-normal">Created {formatPortalDate(project.created_at)}</small></th>{tasks && <td><Finished {...project}/></td>}</tr>)}</tbody>
        </FixedTable> : <Empty title="No projects have team assignments" action={<Link className={buttonVariants({variant:'outline',size:'lg'})} prefetch={false} href={workspaceViewPath(wid,'projects')}>Open Projects</Link>}/>}</section>
    }
    default: return null
  }
}

async function ListeningAnalytics({listening,period,sentiments,href}: {
  listening:NonNullable<CommandCenterAnalytics['listening']>
  period:DashboardPeriod
  sentiments:PromiseLike<{code:string; name:string}[] | null> | null
  href:string
}) {
  const names = new Map((await sentiments)?.map(item=>[item.code,item.name]))
  return <section className={styles.listening} id="listening-analytics"><header>
    <p>{listening.signals} signals · {listening.sources} assigned sources</p>
    <Link className={styles.textLink} prefetch={false} href={href}>Open Market Intelligence <ArrowUpRight size={16} aria-hidden="true"/></Link></header>
    <CommandCenterCharts series={listening.series} breakdown={listening.breakdown.map(item=>({...item,
      label:signalSentimentLabel(item.label,names),
    }))} period={period.unit} trend="Signals collected" distribution="Sentiment" unit="Signals"/>
    {listening.lastSync && <CardFooter className={styles.footer}>Last successful sync · {formatPortalTime(listening.lastSync)}</CardFooter>}</section>
}
