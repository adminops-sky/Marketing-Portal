import { BulkBar } from '@/components/bulk-actions'
import { bulkLoading, DataTable, FixedTable, TableFilters, TablePanel, TableSearch, type Column } from '@/components/data-table'
import { LoadFailure } from '@/components/load-failure'
import type { LoadError } from '@/lib/load-problem'
import { sortRows, tableState, type TableState } from '@/lib/table-state'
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
import { slicePage } from '@/lib/page-size'
import { Submit } from '@/components/submit'
import { buttonVariants } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { workspaceViewName, workspaceViewPath } from './navigation'
import { type requireWorkspace } from './session'
import { accountAction, deleteDirectoryRecord, saveAccountGroup } from './account-actions'
import { accountGroupCatalog, accountGroupCode, accountOptions, canManageAccounts, isMissingAccountGroupRpc, legacyAccountGroups, type AccountGroup } from './time-management'
import { changeRecords } from './bulk-changes'
import { DetailSheet } from './detail-sheet'
import { ConfirmAction, DeleteRecordDialog } from './record-controls'
import { loadMissionControl } from './mission-control-data'
import { directoryFilters, type DirectoryQuery } from './directory-filters'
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
      description={canSeeTasks ? 'See how much work came in, where it stands and what is due next.' : 'Open the tools available in this workspace.'}
      action={<div className={styles.headingActions}>
        {canSeeTime && <Link className={buttonVariants({variant:'outline',size:'lg'})} href={workspaceViewPath(wid,'time')}>
          <Clock3 aria-hidden="true"/>Time tracker
        </Link>}
        {canSeeTasks && <Link className={buttonVariants({size:'lg'})} href={workspaceViewPath(wid,'tasks')+'?layout=board'}>
          <ClipboardList aria-hidden="true"/>Task board
        </Link>}
      </div>}/>
    <div className={styles.panelStack}>
      {canSeeTime && mission && <Suspense>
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
  if (!timers.length) return null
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
  const {q,status}=directoryFilters(query,accountStatuses)
  const wid = ctx.workspace.id
  const canManage = canManageAccounts(ctx.role)
  const canEdit = canManage && ctx.sectionLevels.accounts!=='view'
  const canDelete = canManage && ctx.sectionLevels.accounts==='full'
  // The database lists active accounts first, then by name.
  const table=tableState(workspaceViewPath(wid,'accounts'),query,canManage
    ? {sorts:['name','group','people','seconds','status'],sort:'status',filters:{q,status}} : {sorts:['name','group'],sort:'name',filters:{q}})
  const here:Record<string,string>=table.page>1 ? {page:String(table.page)} : {}
  // Both start now. The heading needs the groups, the rows need everything.
  const listing=Promise.resolve(canManage ? ctx.db.rpc('time_account_registry',{wid}) : ctx.db.rpc('time_account_options',{wid}))
  const catalog=canManage ? await ctx.db.rpc('time_account_group_catalog',{wid}) : null
  const needsMigration = isMissingAccountGroupRpc(catalog?.error?.code)
  if (catalog?.error && !needsMigration) throw new Error('Client accounts are unavailable.')
  const groups = catalog && !needsMigration ? accountGroupCatalog.parse(catalog.data) : legacyAccountGroups
  const back=<Link className={buttonVariants({variant:'outline',size:'lg'})} href={table.href(here)}>Back to accounts</Link>
  if (selected!==undefined) {
    const {data,error}=await listing
    if (error) throw new Error('Client accounts are unavailable.')
    if (canManage) {
      const account=registry.parse(data).find(row=>!row.archived && row.id===selected)
      if (!account) notFound()
      return <>
        <PageHeading title="Client accounts" description={managedAccounts} action={back}/>
        <AccountAssignments ctx={ctx} account={account} canEdit={canEdit} returnTo={{q,status,...table.kept,...here}}/>
      </>
    }
    const assigned=accountOptions.parse(data).accounts.filter(row=>row.id===selected)
    if (!assigned.length) notFound()
    return <>
      <PageHeading title="Client accounts" description={ownAccounts} action={back}/>
      <TablePanel label="My client accounts"><DataTable label="Client accounts" anchor="account" table={table} rows={assigned}
        columns={ownAccountColumns(groups).map(column=>({...column,sort:undefined}))}/></TablePanel>
    </>
  }
  const label=canManage ? 'Account directory' : 'My client accounts'
  const columns=canManage ? accountColumns({wid,groups,canEdit,canDelete,table}) : ownAccountColumns(groups)
  return <>
    <PageHeading title="Client accounts" description={canManage ? managedAccounts : ownAccounts}
      action={canEdit && groups.length>0 && <AccountEditor wid={wid} groups={groups}/>}/>
    {ctx.role==='owner' && canDelete && <AccountGroupSettings wid={wid} groups={groups} open={query.manageGroups==='1'} needsMigration={needsMigration}/>}
    <TablePanel fill id="account-directory" label={label}>
      <TableFilters label="Account directory" table={table}>
        <TableSearch label="Account name" placeholder="Search by account name" value={q}/>
        {canManage && <FormSelect name="status" label="Account status" hideLabel defaultValue={status}
          options={[{value:'',label:'All statuses'},...Object.entries(accountStatuses).map(([value,label])=>({value,label}))]}/>}
      </TableFilters>
      <Suspense key={table.href({page:String(table.page)})} fallback={<DataTable<{id:string}> label="Client accounts" table={table} columns={columns as Column<{id:string}>[]}
        bulk={canEdit ? bulkLoading : undefined}/>}>
        {canManage ? <AccountRows listing={listing} table={table} q={q} status={status} access={{wid,groups,canEdit,canDelete}}/>
          : <OwnAccountRows listing={listing} table={table} q={q} groups={groups}/>}
      </Suspense>
    </TablePanel>
  </>
}

const managedAccounts='Manage time logging access and compare hours over the last 30 days.'
const ownAccounts='Accounts assigned to you for time logging.'
type Account=z.infer<typeof registry>[number]
type Listing={data:unknown;error:LoadError}
type AccountAccess={wid:string;groups:AccountGroup[];canEdit:boolean;canDelete:boolean}
const groupName=(groups:AccountGroup[],row:{group:string;groupName?:string|null})=>row.groupName ?? groups.find(({code})=>code===row.group)?.name
const noMatch=<Empty title="No matching accounts">Try another name or clear the filters.</Empty>

async function AccountRows({listing,table,q,status,access}:{listing:Promise<Listing>;table:TableState;q:string;status:string;access:AccountAccess}) {
  const {data,error}=await listing
  const all=error ? [] : registry.parse(data)
  const found=sortRows(all.filter(row=>(!status || row.archived===(status==='archived')) && row.name.toLowerCase().includes(q.toLowerCase())),table.sort,
    (row,key)=>key==='status' ? Number(row.archived) : key==='group' ? groupName(access.groups,row) : row[key as 'name'|'people'|'seconds'])
  const {rows,page}=slicePage(found,table.page,table.size)
  const shown={...table,page}
  return <DataTable label="Client accounts" table={shown} rows={rows} total={found.length}
    bulk={access.canEdit ? {noun:'account',rows:rows.map(({id,name,group})=>({id,name,version:group})),bar:<BulkBar actions={[
      {label:'Set status',done:'updated',run:changeRecords.bind(null,access.wid,'setAccountStatus'),
        options:Object.entries(accountStatuses).map(([value,label])=>({value,label}))},
      ...(access.canDelete ? [{label:'Delete',done:'deleted',run:changeRecords.bind(null,access.wid,'deleteAccounts'),
        confirm:'This is permanent. An account with linked work stays: archive it to keep its history.'}] : [])]}/>} : undefined}
    columns={accountColumns({...access,table:shown,peak:Math.max(1,...all.map(row=>row.seconds))})}
    failure={error && <LoadFailure what="Client accounts" error={error} from="Client accounts"/>}
    empty={all.length ? noMatch : <Empty title="No client accounts yet">{access.canEdit ? 'Add an account to assign staff and track their time.' : 'Accounts will appear here when your team adds them.'}</Empty>}/>
}

async function OwnAccountRows({listing,table,q,groups}:{listing:Promise<Listing>;table:TableState;q:string;groups:AccountGroup[]}) {
  const {data,error}=await listing
  const all=error ? [] : accountOptions.parse(data).accounts
  const found=sortRows(all.filter(row=>row.name.toLowerCase().includes(q.toLowerCase())),table.sort,(row,key)=>key==='group' ? groupName(groups,row) : row.name)
  const {rows,page}=slicePage(found,table.page,table.size)
  return <DataTable label="Client accounts" anchor="account" table={{...table,page}} rows={rows} total={found.length} columns={ownAccountColumns(groups)}
    failure={error && <LoadFailure what="Client accounts" error={error} from="Client accounts"/>}
    empty={all.length ? noMatch : <Empty title="No assigned accounts">Accounts assigned to you will appear here.</Empty>}/>
}

function ownAccountColumns(groups:AccountGroup[]):Column<z.infer<typeof accountOptions>['accounts'][number]>[] {
  return [
    {label:'Account',sort:'name',cell:({name})=><bdi>{name}</bdi>},
    {label:'Group',sort:'group',cell:row=><bdi>{groupName(groups,row)}</bdi>},
  ]
}

function accountColumns({wid,groups,canEdit,canDelete,table,peak=1}:AccountAccess & {table:TableState;peak?:number}):Column<Account>[] {
  return [
    {label:'Account',sort:'name',cell:({name})=><bdi>{name}</bdi>},
    {label:'Group',sort:'group',cell:row=><bdi>{groupName(groups,row)}</bdi>},
    {label:'Assigned',sort:'people',cell:({people})=>people},
    {label:'Hours (30 days)',sort:'seconds',cell:({seconds})=><span className={directory.hours}>{hours.format(seconds/3600)} h
      <span aria-hidden="true"><span style={{width:seconds/peak*100+'%'}}/></span></span>},
    {label:'Status',sort:'status',cell:({archived})=><span className={'badge '+(!archived?'badge-green':'')}>{archived?'Archived':'Active'}</span>},
    {label:'Manage',wide:true,className:directory.manage,cell:row=><div className={directory.actions}>
      {!row.archived && <Link prefetch={false} className={buttonVariants({variant:'outline',size:'lg'})}
        aria-label={(canEdit?'Manage assignments for ':'View assignments for ')+row.name}
        href={table.path+'?'+new URLSearchParams({...table.params,...(table.page>1 ? {page:String(table.page)} : {}),account:row.id})}><Users aria-hidden="true"/>Assignments</Link>}
      {canEdit && <AccountEditor key={JSON.stringify([row.name,row.group,row.archived])} wid={wid} row={row} groups={groups}/>}
      {canDelete && <DeleteRecordDialog kind="account" name={row.name} size="icon" description="Archive accounts with linked work from Edit to keep their history."
        action={deleteDirectoryRecord.bind(null,wid,'account',row.id)}/>}
    </div>},
  ]
}

async function AccountAssignments({ctx,account,canEdit,returnTo}:{ctx:Context;account:Account;canEdit:boolean;returnTo:Record<string,string>}) {
  const wid=ctx.workspace.id
  const [result, departments] = await Promise.all([
    ctx.db.rpc('time_account_members', { wid, account: account.id }),
    ctx.db.from('workspace_departments').select('code,name').eq('workspace_id',wid),
  ])
  if (result.error || departments.error) throw new Error('Client account assignments are unavailable.')
  const people = accountMembers.parse(result.data)
  const departmentNames = new Map(departments.data.map(({ code, name }) => [code, name]))
  return <section className="panel" id="account-members" tabIndex={-1} aria-labelledby="account-members-title">
    <header className="panel-header"><div><h2 id="account-members-title">Assignments for <bdi>{account.name}</bdi></h2>
      <p>{people.filter(person=>person.assigned).length} of {people.length} eligible members assigned</p>
    </div></header>
    {people.length ? <FixedTable label="Account member assignments">
      <thead><tr><th scope="col">Member</th><th scope="col">Department</th><th className={directory.manage} scope="col">Time logging access</th></tr></thead>
      <tbody>{people.map(person => <tr key={person.id}>
        <th scope="row"><bdi>{person.email ?? 'Workspace member'}</bdi></th>
        <td>{person.department ? departmentNames.get(person.department) ?? person.department : 'Unassigned'}</td>
        <td className={directory.manage}><div className={directory.actions}>
          <span className={'badge '+(person.assigned?'badge-green':'')}>{person.assigned?'Assigned':'Unassigned'}</span>
          {canEdit && <form action={accountAction.bind(null,wid,'assign',account.id)} aria-label={'Time logging access for '+(person.email ?? 'workspace member')}>
            <input type="hidden" name="member" value={person.id}/>
            {Object.entries(returnTo).map(([name,value])=>value && <input key={name} type="hidden" name={name} value={value}/>)}
            {person.assigned ? <ConfirmAction label="Remove assignment" name="assigned" value="no"
              description={<>Remove time logging access for <bdi>{person.email ?? 'this member'}</bdi> on <bdi>{account.name}</bdi>?</>}/>
              : <Submit secondary name="assigned" value="yes">Assign member</Submit>}
          </form>}
        </div></td>
      </tr>)}</tbody></FixedTable> : <Empty title="No eligible members">No workspace members are eligible for this account.</Empty>}
  </section>
}
