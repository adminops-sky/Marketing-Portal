import { notFound } from 'next/navigation'
import { Suspense } from 'react'
import Link from 'next/link'
import { ArrowUpRight, BriefcaseBusiness, CalendarCheck, ChevronDown, ClipboardList, Clock3, FolderKanban, Megaphone, Pencil, Plus, Users } from 'lucide-react'
import { z } from 'zod'
import { Empty, Field } from '@/components/fields'
import { initialSectionPeriod } from './dashboard-range'
import type { PeriodQuery } from './command-center-period'
import { DashboardRangeRegion } from './dashboard-range-region'
import { PersonalSection } from './personal-section'
import { LiveTime } from '@/components/live-time'
import { PageHeading } from '@/components/page-heading'
import { Submit } from '@/components/submit'
import { buttonVariants } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { workspaceViewName, workspaceViewPath } from './navigation'
import { type requireWorkspace } from './session'
import { accountAction, deleteDirectoryRecord, saveAccountGroup } from './account-actions'
import { accountGroupCatalog, accountGroupCode, accountOptions, canManageAccounts, isMissingAccountGroupRpc, legacyAccountGroups, type AccountGroup } from './time-management'
import { DetailSheet } from './detail-sheet'
import { ConfirmAction, DeleteRecordDialog } from './record-controls'
import { loadMissionControl } from './mission-control-data'
import { DirectoryFilters, directoryFilters, type DirectoryQuery } from './directory-filters'
import directory from './directory.module.css'
import styles from './operations.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

export function Operations({ctx,query}: {ctx:Context;query:PeriodQuery}) {
  const wid = ctx.workspace.id
  const {period} = initialSectionPeriod('mission-review',query)
  const canSeeTime = ctx.features.includes('time')
  const canSeeTasks = ctx.features.includes('tasks')
  const mission = canSeeTasks || canSeeTime ? loadMissionControl(ctx,canSeeTasks,canSeeTime,period) : undefined
  const destinations = [
    { view: 'accounts', name: 'Client accounts', description: 'Accounts for time logging', icon: BriefcaseBusiness, query: '' },
    { view: 'projects', name: 'Projects', description: 'Project work and deadlines', icon: FolderKanban, query: '' },
    { view: 'campaigns', name: 'Campaigns', description: 'Planned and active campaigns', icon: Megaphone, query: '' },
    ...(['owner', 'md', 'head'].includes(ctx.role)
      ? [{ view: 'time' as const, name: 'Fortnight review',
        description: ctx.sectionLevels.time === 'view' ? 'Pending time from both weeks' : 'Approve time from both weeks',
        icon: CalendarCheck, query: '?scope=review&period=2w&status=pending' }]
      : []),
  ] as const
  const links = destinations.filter(item=>ctx.features.includes(item.view)).map(item=>({...item,href:workspaceViewPath(wid,item.view)+item.query}))

  return <>
    <PageHeading title={workspaceViewName('operations')}
      description={canSeeTasks ? 'Track new tasks by status and see what’s due next.' : 'Open the tools available in this workspace.'}
      action={<div className={styles.headingActions}>
        {canSeeTime && <Link className={buttonVariants({variant:'outline',size:'lg'})} href={workspaceViewPath(wid,'time')}>
          <Clock3 aria-hidden="true"/>Time tracker
        </Link>}
        {canSeeTasks && <Link className={buttonVariants({size:'lg'})} href={workspaceViewPath(wid,'tasks')+'?layout=board'}>
          <ClipboardList aria-hidden="true"/>Task board
        </Link>}
      </div>}/>
    <div className={styles.panelStack}>
      {canSeeTime && mission && <Suspense fallback={<p className={styles.missionHint} role="status">Checking timers…</p>}>
        <MissionTimerPanel mission={mission}/>
      </Suspense>}
      {canSeeTasks && <DashboardRangeRegion ctx={ctx} section="mission-review" query={query}
        render={selected=><PersonalSection ctx={ctx} section="mission-review" period={selected} pending={mission}/>}/>}
      {links.length>0 && <nav aria-label="Work and approvals" className="panel">
        <ul className={styles.missionLinks}>
          {links.map(({ href, name, description, icon: Icon }) =>
            <li key={name}><Link href={href}>
              <Icon size={16} aria-hidden="true"/>
              <span><strong>{name}</strong><small>{description}</small></span>
              <ArrowUpRight size={15} aria-hidden="true"/>
            </Link></li>)}
        </ul>
      </nav>}
    </div>
  </>
}

async function MissionTimerPanel({mission}:{mission:ReturnType<typeof loadMissionControl>}) {
  const {data}=await mission
  if (!data) return <p className={styles.missionHint} role="status">Timer status could not load.</p>
  const {timers,running,paused}=data
  if (!timers.length) return <p className={styles.missionHint}>No timers running or paused.</p>
  return <section className="panel" aria-label="Current timers">
    <header className="panel-header">
      <h2>My timers</h2>
      <p>{running} running · {paused} paused</p>
    </header>
    <ul className={styles.missionTimers} aria-label="Recent active task timers">
      {timers.map(timer=><li key={timer.id}>
        <div className={styles.missionTimerTask}>
          <strong><bdi>{timer.title || timer.note || 'Task timer'}</bdi></strong>
          <small data-running={timer.state==='running'}>{timer.state==='running'?'Running':'Paused'}</small>
        </div>
        <span className={styles.missionElapsed}><LiveTime elapsed={timer.elapsed_seconds} resumed={timer.resumed_at}/></span>
      </li>)}
    </ul>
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

const accountStatuses={active:'Active',archived:'Archived'}

export async function ClientAccounts({ctx,query}: {ctx:Context;query:DirectoryQuery}) {
  const selected=query.account
  const filters=directoryFilters(query,accountStatuses)
  const needle=filters.q.toLowerCase()
  const wid = ctx.workspace.id
  const canManage = canManageAccounts(ctx.role)
  const canEdit = canManage && ctx.sectionLevels.accounts!=='view'
  const canDelete = canManage && ctx.sectionLevels.accounts==='full'
  const path = workspaceViewPath(wid, 'accounts')
  const [options, records, catalog] = await Promise.all([
    canManage ? null : ctx.db.rpc('time_account_options', { wid }),
    canManage ? ctx.db.rpc('time_account_registry', { wid }) : null,
    canManage ? ctx.db.rpc('time_account_group_catalog', { wid }) : null,
  ])
  const needsMigration = isMissingAccountGroupRpc(catalog?.error?.code)
  if (options?.error || records?.error || (catalog?.error && !needsMigration)) throw new Error('Client accounts are unavailable.')
  const own = options ? accountOptions.parse(options.data).accounts : []
  const groups = catalog && !needsMigration ? accountGroupCatalog.parse(catalog.data) : legacyAccountGroups
  const groupNames = new Map(groups.map(({ code, name }) => [code, name]))
  const rows = canManage ? registry.parse(records?.data) : []
  const account = rows.find(row => !row.archived && row.id === selected)
  const assigned = own.find(row=>row.id===selected)
  const visible=rows.filter(row=>(!filters.status || row.archived===(filters.status==='archived')) &&
    row.name.toLowerCase().includes(needle))
  const mine=own.filter(row=>assigned ? row.id===assigned.id : row.name.toLowerCase().includes(needle))
  const back=path+(Object.keys(filters.params).length?'?'+new URLSearchParams(filters.params):'')+'#account-directory'
  const peak=Math.max(1,...rows.map(row=>row.seconds))
  if (selected!==undefined && !account && !assigned) notFound()
  const [result, departments] = account ? await Promise.all([
    ctx.db.rpc('time_account_members', { wid, account: account.id }),
    ctx.db.from('workspace_departments').select('code,name').eq('workspace_id',wid),
  ]) : [null, null]
  if (result?.error || departments?.error) throw new Error('Client account assignments are unavailable.')
  const people = result ? accountMembers.parse(result.data) : []
  const departmentNames = new Map(departments?.data?.map(({ code, name }) => [code, name]))
  const departmentName = (code: string | null) => code ? departmentNames.get(code) ?? code : 'Unassigned'

  return <>
    <PageHeading title="Client accounts" description={canManage
      ? 'Manage time logging access and compare hours over the last 30 days.'
      : 'Accounts assigned to you for time logging.'} action={account || assigned
        ? <Link className={buttonVariants({variant:'outline',size:'lg'})} href={back}>Back to accounts</Link>
        : canEdit && groups.length ? <AccountEditor wid={wid} groups={groups}/> : undefined}/>
    {!account && !assigned && ctx.role==='owner' && canDelete &&
      <AccountGroupSettings wid={wid} groups={groups} open={query.manageGroups==='1'} needsMigration={needsMigration}/>}
    {!canManage && <section id="account-directory" className={'panel '+directory.panel} aria-label="My client accounts">
      {!assigned && own.length>0 && <DirectoryFilters path={path} kind="Account" q={filters.q} status=""/>}
      {mine.length ? <ul className="queue-list">{mine.map(row => <li key={row.id} id={'account-'+row.id}>
        <strong><bdi>{row.name}</bdi></strong><span className="badge">{row.groupName ?? groupNames.get(row.group)}</span>
      </li>)}</ul> : own.length ? <Empty title="No matching accounts">Try another name or clear the search.</Empty>
        : <Empty title="No assigned accounts">Accounts assigned to you will appear here.</Empty>}
    </section>}
    {account && <section className={'panel '+directory.panel} id="account-members" tabIndex={-1} aria-labelledby="account-members-title">
      <header className="panel-header"><div><h2 id="account-members-title">Assignments for <bdi>{account.name}</bdi></h2>
        <p>{people.filter(person=>person.assigned).length} of {people.length} eligible members assigned</p>
      </div></header>
      {people.length ? <table className={directory.records} role="table" aria-label="Account member assignments">
        <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Member</th>
          <th role="columnheader" scope="col">Department</th>
          <th role="columnheader" className={directory.end} scope="col">Time logging access</th></tr></thead>
        <tbody role="rowgroup">{people.map(person => <tr role="row" key={person.id}>
          <th scope="row" role="rowheader"><bdi>{person.email ?? 'Workspace member'}</bdi></th>
          <td role="cell"><span className={directory.label} aria-hidden="true">Department</span>{departmentName(person.department)}</td>
          <td role="cell" className={directory.manage}><div className={directory.actions}>
            <span className={'badge '+(person.assigned?'badge-green':'')}>{person.assigned?'Assigned':'Unassigned'}</span>
            {canEdit && <form action={accountAction.bind(null,wid,'assign',account.id)} aria-label={'Time logging access for '+(person.email ?? 'workspace member')}>
              <input type="hidden" name="member" value={person.id}/>
              <input type="hidden" name="q" value={filters.q}/>
              <input type="hidden" name="status" value={filters.status}/>
              {person.assigned ? <ConfirmAction label="Remove assignment" name="assigned" value="no"
                description={<>Remove time logging access for <bdi>{person.email ?? 'this member'}</bdi> on <bdi>{account.name}</bdi>?</>}/>
                : <Submit secondary name="assigned" value="yes">Assign member</Submit>}
            </form>}
          </div></td>
        </tr>)}</tbody></table> : <Empty title="No eligible members">No workspace members are eligible for this account.</Empty>}
    </section>}
    {canManage && !account && <section className={'panel '+directory.panel} id="account-directory" tabIndex={-1} aria-label="Account directory">
      {rows.length>0 && <DirectoryFilters path={path} kind="Account" statuses={accountStatuses} {...filters}/>}
      {visible.length ? <table className={directory.records} role="table" aria-label="Client accounts">
        <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Account</th>
          <th role="columnheader" scope="col">Group</th><th role="columnheader" scope="col">Assigned</th>
          <th role="columnheader" scope="col">Hours (30 days)</th><th role="columnheader" scope="col">Status</th>
          <th role="columnheader" className={directory.end} scope="col">Manage</th></tr></thead>
        <tbody role="rowgroup">{visible.map(row=><tr role="row" key={row.id}>
          <th role="rowheader" scope="row"><bdi>{row.name}</bdi></th>
          <td role="cell"><span className={directory.label} aria-hidden="true">Group</span><bdi>{row.groupName ?? groupNames.get(row.group)}</bdi></td>
          <td role="cell" className={directory.number}>{row.people}<span aria-hidden="true" className={directory.label}> assigned</span></td>
          <td role="cell" className={directory.number}>
            <span className={directory.hours}>{hours.format(row.seconds/3600)} h
              <span aria-hidden="true"><span style={{width:row.seconds/peak*100+'%'}}/></span>
            </span>
          </td>
          <td role="cell"><span className={'badge '+(!row.archived?'badge-green':'')}>{row.archived?'Archived':'Active'}</span></td>
          <td role="cell" className={directory.manage}><div className={directory.actions}>
            {!row.archived && <Link prefetch={false} className={buttonVariants({variant:'outline',size:'lg'})}
              aria-label={(canEdit?'Manage assignments for ':'View assignments for ')+row.name}
              href={path+'?'+new URLSearchParams({...filters.params,account:row.id})}><Users aria-hidden="true"/>Assignments</Link>}
            {canEdit && <AccountEditor key={JSON.stringify([row.name,row.group,row.archived])} wid={wid} row={row} groups={groups}/>}
            {canDelete && <DeleteRecordDialog kind="account" name={row.name} description="Archive accounts with linked work from Edit to keep their history."
              action={deleteDirectoryRecord.bind(null,wid,'account',row.id)}/>}
          </div></td>
        </tr>)}</tbody>
      </table> : rows.length ? <Empty title="No matching accounts">Try another name or clear the filters.</Empty>
        : <Empty title="No client accounts yet">{canEdit ? 'Add an account to assign staff and track their time.' : 'Accounts will appear here when your team adds them.'}</Empty>}
    </section>}
  </>
}
