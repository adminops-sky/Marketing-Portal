import { Suspense } from 'react'
import Link from 'next/link'
import { ArrowUpRight, BriefcaseBusiness, CalendarCheck, ChevronDown, ClipboardList, Clock3, FolderKanban, Megaphone, Pencil, Plus, Users } from 'lucide-react'
import { z } from 'zod'
import { Empty, Field } from '@/components/fields'
import { chartPeriod, chartPeriodParams, type PeriodQuery } from './command-center-period'
import { dashboardSample } from './dashboard-sample'
import { LiveTime } from '@/components/live-time'
import { PageHeading } from '@/components/page-heading'
import { Submit } from '@/components/submit'
import { buttonVariants } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { workspaceViewPath } from './navigation'
import { type requireWorkspace } from './session'
import { accountAction, deleteDirectoryRecord, saveAccountGroup } from './account-actions'
import { accountGroupCatalog, accountGroupCode, accountOptions, canManageAccounts, isMissingAccountGroupRpc, legacyAccountGroups, type AccountGroup } from './time-management'
import { DetailSheet } from './detail-sheet'
import { DeleteRecordDialog } from './record-controls'
import { TaskReviewSummary } from './task-review-summary'
import { loadMissionControl } from './mission-control-data'
import styles from './operations.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

export function Operations({ctx,query}: {ctx:Context;query:PeriodQuery}) {
  const wid = ctx.workspace.id
  const period = chartPeriod(query)
  const sample = query.sample==='1' ? dashboardSample(period) : null
  const sampleParams = chartPeriodParams(period)
  sampleParams.set('sample','1')
  const sampleDashboard = workspaceViewPath(wid,'overview')+'?'+sampleParams.toString()
  const operationsHref = workspaceViewPath(wid,'operations')
  const canSeeTime = Boolean(sample) || ctx.features.includes('time')
  const canSeeTasks = Boolean(sample) || ctx.features.includes('tasks')
  const mission = !sample && (canSeeTasks || canSeeTime) ? loadMissionControl(ctx,canSeeTasks,canSeeTime) : null
  const destinations = [
    { view: 'tasks', name: 'Task board', description: 'See the current stage of the tasks you can access.', icon: ClipboardList, query: '?layout=board' },
    { view: 'accounts', name: 'Client accounts', description: 'See which accounts are available for time logging.', icon: BriefcaseBusiness, query: '' },
    { view: 'projects', name: 'Projects', description: 'Find the projects behind your tasks and campaigns.', icon: FolderKanban, query: '' },
    { view: 'campaigns', name: 'Campaigns', description: 'See planned and active campaigns.', icon: Megaphone, query: '' },
    ...(['owner', 'md', 'head'].includes(ctx.role)
      ? [{ view: 'time' as const, name: 'Fortnight review',
        description: ctx.sectionLevels.time === 'view' ? 'See pending entries from the current and previous workweek.' : 'Approve pending entries from the current and previous workweek.',
        icon: CalendarCheck, query: '?scope=review&period=2w&status=pending' }]
      : []),
  ] as const
  const links = sample ? [
    {href:sampleDashboard+'#task-analytics',name:'Task analytics',description:'Browse sample assignments by assignee or status.',icon:ClipboardList},
    {href:sampleDashboard+'#client-accounts',name:'Client accounts',description:'Compare contributors and logged hours.',icon:BriefcaseBusiness},
    {href:sampleDashboard+'#assigned-projects',name:'Projects',description:'Inspect delivery progress by project.',icon:FolderKanban},
    {href:sampleDashboard+'#listening-analytics',name:'Social listening',description:'Explore signal activity and sentiment.',icon:Megaphone},
  ] : destinations.filter(item=>ctx.features.includes(item.view)).map(item=>({...item,href:workspaceViewPath(wid,item.view)+item.query}))

  return <>
    <PageHeading title="Mission Control" description={sample
      ? 'Preview task progress, ratings, and timers with fictional assignments.'
      : 'Review task progress, check your timers, and open work that needs attention.'}
      action={<div className={styles.headingActions}>
        {sample && <Link className={buttonVariants({variant:'ghost'})} href={sampleDashboard}>Sample dashboard</Link>}
        <Link className={buttonVariants({variant:'outline'})} href={sample ? operationsHref : operationsHref+'?'+sampleParams.toString()}>
          {sample ? 'Back to workspace data' : 'View sample dashboard'}
        </Link>
      </div>}/>
    <div className={styles.missionGrid} data-with-aside={Boolean(canSeeTasks && (canSeeTime || links.length))}>
      {canSeeTasks && <Suspense fallback={<MissionPanelLoading title="Task progress"/>}>
        <MissionTaskProgress mission={mission} sample={sample}/>
      </Suspense>}
      {(canSeeTime || links.length>0) && <div className={styles.panelStack}>
        {canSeeTime && <Suspense fallback={<MissionPanelLoading title="Time tracker"/>}>
          <MissionTimerPanel mission={mission} sample={sample} wid={wid}/>
        </Suspense>}
        {links.length>0 && <section className="panel" aria-labelledby="operations-work">
          <header className="panel-header"><h2 id="operations-work">Work and approvals</h2></header>
          <ul className={styles.missionLinks}>
            {links.map(({ href, name, description, icon: Icon }) =>
              <li key={name}><Link href={href}>
                <span className={styles.missionLinkIcon}><Icon size={16} aria-hidden="true"/></span>
                <span><strong>{name}</strong><small>{description}</small></span>
                <ArrowUpRight size={15} aria-hidden="true"/>
              </Link></li>)}
          </ul>
        </section>}
      </div>}
    </div>
  </>
}

type MissionData = {
  mission:ReturnType<typeof loadMissionControl> | null
  sample:ReturnType<typeof dashboardSample> | null
}

function MissionPanelLoading({title}:{title:string}) {
  return <section className="panel" aria-busy="true">
    <header className="panel-header"><h2>{title}</h2></header>
    <p className="px-4 pb-4 text-sm text-muted-foreground" role="status">Loading…</p>
  </section>
}

async function MissionTaskProgress({mission,sample}:MissionData) {
  const result = await mission
  return <TaskReviewSummary mine={result?.mine??false}
    totals={sample?.review.totals ?? result?.data?.review ?? null}
    trend={sample?.missionTrend ?? result?.data?.trend ?? []}/>
}

async function MissionTimerPanel({mission:pendingMission,sample,wid}:MissionData & {wid:string}) {
  const mission = await pendingMission
  const timers = sample?.timers.map(timer=>({...timer,title:timer.tasks.title})) ?? mission?.data?.timers ?? []
  const running = mission?.data?.running ?? timers.filter(timer=>timer.state==='running').length
  const paused = mission?.data?.paused ?? timers.length-running
  return <section className={'panel '+styles.missionTimer} aria-labelledby="operations-timer-title">
    <header className="panel-header">
      <div className={styles.missionTimerTitle}><Clock3 size={17} aria-hidden="true"/><h2 id="operations-timer-title">Time tracker</h2></div>
      {!sample && <Link className="quiet-link" href={workspaceViewPath(wid,'time')}>
        Open tracker <ArrowUpRight size={14} aria-hidden="true"/>
      </Link>}
    </header>
    {!sample && !mission?.data ? <p className={styles.missionHint} role="status">Timer status could not load.</p>
      : timers.length ? <>
        <p className={styles.missionHint}>
          <strong>{running}</strong> running <span aria-hidden="true">·</span> <strong>{paused}</strong> paused
        </p>
        <ul className={styles.missionTimers} aria-label="Recent active task timers">
          {timers.map(timer=><li key={timer.id}>
            <div className={styles.missionTimerTask}>
              <strong><bdi>{timer.title || timer.note || 'Task timer'}</bdi></strong>
              <small data-running={timer.state==='running'}>{timer.state==='running'?'Running':'Paused'}</small>
            </div>
            <span className={styles.missionElapsed}><LiveTime elapsed={timer.elapsed_seconds} resumed={timer.resumed_at}/></span>
          </li>)}
        </ul>
      </> : <p className={styles.missionHint}>No timers running or paused.</p>}
  </section>
}

const registry = z.array(z.object({
  id: z.uuid(), name: z.string(), group: accountGroupCode, groupName: z.string().optional(),
  archived: z.boolean(), people: z.number(), seconds: z.number(),
}))
const accountMembers = z.array(z.object({
  id: z.uuid(), email: z.string().nullable(), department: z.string().nullable(), assigned: z.boolean(),
}))
const hours = new Intl.NumberFormat('en', {maximumFractionDigits:1})

function AccountFields({ row, groups }: { row?: z.infer<typeof registry>[number]; groups: AccountGroup[] }) {
  return <>
    <Field label="Account name"><Input name="name" required maxLength={100} defaultValue={row?.name}/></Field>
    <FormSelect label="Account group" name="group" required
      defaultValue={row?.group ?? (groups.some(group=>group.code==='ext') ? 'ext' : groups[0]?.code)}
      options={[
        ...groups.map(({code,name})=>({value:code,label:name})),
        ...(row && !groups.some(group=>group.code===row.group) ? [{value:row.group,label:row.groupName ?? 'Current group'}] : []),
      ]}/>
  </>
}

function AccountEditor({ wid, row, groups }: { wid: string; row?: z.infer<typeof registry>[number]; groups: AccountGroup[] }) {
  return <DetailSheet title={row?'Edit client account':'Add client account'}
    description={row?.name ?? 'Create an account to assign staff and track their time.'}
    accessibleLabel={row?'Edit account '+row.name:undefined}
    label={row?<><Pencil aria-hidden="true"/>Edit</>:<><Plus aria-hidden="true"/>Add client account</>} primary={!row} triggerVariant="ghost">
    <form className="form-grid single" action={accountAction.bind(null,wid,'save',row?.id??null)}>
      <AccountFields row={row} groups={groups}/>
      <div className={styles.rowActions}>
        <Submit name="archive" value={row?.archived?'yes':'no'}>{row?'Save account':'Add account'}</Submit>
        {row && <Submit secondary name="archive" value={row.archived?'no':'yes'}>
          {row.archived?'Restore account':'Archive account'}
        </Submit>}
      </div>
    </form>
  </DetailSheet>
}

function GroupEditor({ wid, group }: { wid: string; group?: AccountGroup }) {
  return <DetailSheet title={group ? 'Edit account group' : 'Create account group'}
    description={group?.name ?? 'Group client accounts for time logging and reporting.'}
    label={group ? <><Pencil aria-hidden="true"/>Edit</> : <><Plus aria-hidden="true"/>Create group</>}
    accessibleLabel={group ? 'Edit group '+group.name : undefined}
    primary={!group} triggerVariant="ghost">
    <form className="form-grid single" action={saveAccountGroup.bind(null,wid)}>
      {group && <input type="hidden" name="group" value={group.code}/>}
      <Field label="Group name"><Input name="name" defaultValue={group?.name} required maxLength={100}/></Field>
      <div className="form-actions"><Submit>{group ? 'Save group' : 'Create group'}</Submit></div>
    </form>
  </DetailSheet>
}

function AccountGroupSettings({ wid, groups, open, needsMigration }: {
  wid: string; groups: AccountGroup[]; open: boolean; needsMigration: boolean
}) {
  return <details id="account-groups" className={'panel create-panel '+styles.groupPanel} suppressHydrationWarning open={open || !groups.length || undefined}>
    <summary><ChevronDown size={16} aria-hidden="true"/> Account groups</summary>
    {needsMigration ? <p className="form-empty">Apply the latest database migration to manage account groups.</p>
      : <div>
        <div className={styles.groupHeader}><GroupEditor key={groups.length} wid={wid}/></div>
        {groups.length ? <ul className={styles.groupList} aria-label="Account groups">
          {groups.map(group => <li key={group.code}>
            <span dir="auto">{group.name}</span>
            <div className={styles.rowActions}>
              <GroupEditor key={group.name} wid={wid} group={group}/>
              <DeleteRecordDialog kind="group" name={group.name}
                description="Move any accounts in this group before deleting it."
                action={deleteDirectoryRecord.bind(null,wid,'group',group.code)}/>
            </div>
          </li>)}
        </ul> : <Empty title="No account groups">Create a group before adding client accounts.</Empty>}
      </div>}
  </details>
}

export async function ClientAccounts({ ctx, selected, manageGroups }: { ctx: Context; selected: unknown; manageGroups: boolean }) {
  const wid = ctx.workspace.id
  const canManage = canManageAccounts(ctx.role)
  const canEdit = canManage && ctx.sectionLevels.accounts!=='view'
  const canDelete = canManage && ctx.sectionLevels.accounts==='full'
  const path = workspaceViewPath(wid, 'accounts')
  const [options, records, catalog] = await Promise.all([
    ctx.db.rpc('time_account_options', { wid }),
    canManage ? ctx.db.rpc('time_account_registry', { wid }) : null,
    canManage ? ctx.db.rpc('time_account_group_catalog', { wid }) : null,
  ])
  const needsMigration = isMissingAccountGroupRpc(catalog?.error?.code)
  if (options.error || records?.error || (catalog?.error && !needsMigration)) throw new Error('Client accounts are unavailable.')
  const own = accountOptions.parse(options.data)
  const groups = catalog && !needsMigration ? accountGroupCatalog.parse(catalog.data) : legacyAccountGroups
  const groupNames = new Map(groups.map(({ code, name }) => [code, name]))
  const rows = canManage ? registry.parse(records?.data) : []
  const account = rows.find(row => !row.archived && row.id === selected)
  const [result, departments] = account ? await Promise.all([
    ctx.db.rpc('time_account_members', { wid, account: account.id }),
    ctx.db.from('workspace_departments').select('code,name').eq('workspace_id',wid),
  ]) : [null, null]
  if (result?.error) throw new Error('Client account assignments are unavailable.')
  const people = result ? accountMembers.parse(result.data) : []
  const departmentNames = new Map(departments?.data?.map(({ code, name }) => [code, name]))
  const departmentName = (code: string | null) => code ? departmentNames.get(code) ?? code : 'Unassigned'

  return <>
    <PageHeading title="Client accounts" description={canManage
      ? 'Manage accounts and choose who can log time against them.'
      : 'Accounts assigned to you for time logging.'} action={canEdit && groups.length ? <AccountEditor key={rows.length} wid={wid} groups={groups}/> : undefined}/>
    {ctx.role === 'owner' && <AccountGroupSettings wid={wid} groups={groups} open={manageGroups} needsMigration={needsMigration}/>}
    {!canManage && <section className={'panel '+styles.directory} aria-label="My client accounts">
      {own.accounts.length ? <ul className="queue-list">{own.accounts.map(row => <li key={row.id}>
        <strong>{row.name}</strong><span className="badge">{row.groupName ?? groupNames.get(row.group)}</span>
      </li>)}</ul> : <Empty title="No assigned accounts">Accounts assigned to you will appear here.</Empty>}
    </section>}
    {account && <section className={'panel '+styles.directory+' '+styles.assignmentPanel} id="account-members" aria-labelledby="account-members-title">
      <header className="panel-header"><div><h2 id="account-members-title">Assignments for {account.name}</h2>
        <p>{people.filter(person=>person.assigned).length} of {people.length} eligible members assigned</p>
      </div><Link className={buttonVariants({variant:'outline',size:'lg'})} href={path+'#account-directory'}>Back to accounts</Link></header>
      {people.length ? <div className={styles.scrollTable} role="region" aria-label="Account member assignments" tabIndex={0}><table>
        <thead><tr><th scope="col">Member</th><th className={styles.fromTablet} scope="col">Department</th>
          <th className={styles.end} scope="col">Time logging access</th></tr></thead>
        <tbody>{people.map(person => <tr key={person.id}>
          <th scope="row">{person.email ?? 'Workspace member'}<small className={styles.onMobile}>{departmentName(person.department)}</small></th>
          <td className={styles.fromTablet}>{departmentName(person.department)}</td>
          <td className={styles.end}><div className={styles.rowActions}>
            <span className={'badge '+(person.assigned?'badge-green':'')}>{person.assigned?'Assigned':'Unassigned'}</span>
            {canEdit && <form action={accountAction.bind(null, wid, 'assign', account.id)}>
              <input type="hidden" name="member" value={person.id}/>
              <Submit secondary name="assigned" value={person.assigned ? 'no' : 'yes'}>{person.assigned ? 'Remove assignment' : 'Assign member'}</Submit>
            </form>}
          </div></td>
        </tr>)}</tbody></table></div> : <Empty title="No eligible members">Invite staff to assign this account.</Empty>}
    </section>}
    {canManage && <section className={'panel '+styles.directory} id="account-directory" aria-labelledby="account-directory-title">
      <header className="panel-header"><div><h2 id="account-directory-title">Account directory</h2>
        <p>{rows.length} {rows.length===1?'account':'accounts'} · Hours in the last 30 days</p></div></header>
      {rows.length ? <div className={styles.scrollTable} role="region" aria-label="Client account directory" tabIndex={0}><table>
        <thead><tr><th scope="col">Account</th><th className={styles.fromTablet} scope="col">Group</th>
          <th className={styles.fromTablet+' '+styles.numeric} scope="col">People</th>
          <th className={styles.fromTablet+' '+styles.numeric} scope="col">Hours</th><th className={styles.fromTablet} scope="col">Status</th>
          <th className={styles.end} scope="col">Manage</th></tr></thead>
        <tbody>{rows.map(row=><tr key={row.id} className={account?.id===row.id?styles.selectedRow:undefined}>
          <th scope="row"><bdi>{row.name}</bdi><small className={styles.onMobile}>
            {row.groupName ?? groupNames.get(row.group)} · {row.archived?'Archived':'Active'}<br/>{row.people} assigned · {hours.format(row.seconds/3600)} h
          </small></th>
          <td className={styles.fromTablet}>{row.groupName ?? groupNames.get(row.group)}</td>
          <td className={styles.fromTablet+' '+styles.numeric}>{row.people}</td>
          <td className={styles.fromTablet+' '+styles.numeric}>{hours.format(row.seconds/3600)}</td>
          <td className={styles.fromTablet}><span className={'badge '+(!row.archived?'badge-green':'')}>{row.archived?'Archived':'Active'}</span></td>
          <td className={styles.end}><div className={styles.rowActions}>
            {!row.archived && <Link className={buttonVariants({variant:'ghost',size:'lg'})}
              aria-current={account?.id===row.id?'location':undefined}
              aria-label={(canEdit?'Manage assignments for ':'View assignments for ')+row.name}
              href={path+'?account='+row.id+'#account-members'}><Users aria-hidden="true"/>Assignments</Link>}
            {canEdit && <AccountEditor key={JSON.stringify([row.name,row.group,row.archived])} wid={wid} row={row} groups={groups}/>}
            {canDelete && <DeleteRecordDialog kind="account" name={row.name} description="Archive accounts with linked work from Edit to keep their history."
              action={deleteDirectoryRecord.bind(null,wid,'account',row.id)}/>}
          </div></td>
        </tr>)}</tbody></table></div> : <Empty title="No client accounts yet">Add an account to assign staff and track their time.</Empty>}
    </section>}
  </>
}
