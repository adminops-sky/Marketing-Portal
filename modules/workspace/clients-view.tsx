import { cache } from 'react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ChevronDown, Pencil, Plus, UserPlus } from 'lucide-react'
import { z } from 'zod'
import { BulkBar } from '@/components/bulk-actions'
import { DataTable, TableFilters, TablePanel, TableSearch, type Column } from '@/components/data-table'
import { Empty, Field } from '@/components/fields'
import { LoadFailure } from '@/components/load-failure'
import { PageHeading } from '@/components/page-heading'
import { PendingLink } from '@/components/pending-link'
import { buttonVariants } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import type { LoadError } from '@/lib/load-problem'
import { slicePage } from '@/lib/page-size'
import { dayText } from '@/lib/portal-time'
import { sortRows, tableState } from '@/lib/table-state'
import { deleteDirectoryRecord, saveAccountGroup } from './account-actions'
import { changeRecords } from './bulk-changes'
import { clientList } from './client-data'
import { HealthLimits, NewClient, type ClientOptions, type ClientStart } from './client-form'
import { ClientHealth } from './client-health'
import { clientStatuses, healthLabels, healthLevel, type ClientRow } from './clients'
import { DetailSheet } from './detail-sheet'
import { directoryFilters, type DirectoryQuery } from './directory-filters'
import { workspaceViewPath } from './navigation'
import { DeleteRecordDialog, RecordEditForm } from './record-controls'
import type { requireWorkspace } from './session'
import { canManageAccounts, type AccountGroup } from './time-management'
import directory from './directory.module.css'
import styles from './operations.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

const groupCatalog = cache(async (ctx:Context)=>ctx.db.rpc('time_account_group_catalog',{wid:ctx.workspace.id}))

/** Everybody who can work on clients. */
const clientStaff = cache(async (ctx:Context)=>
  ctx.db.from('workspace_members').select('user_id,display_name').eq('workspace_id',ctx.workspace.id).not('role','in','(md,viewer)').order('display_name'))

/** The choices of the client form that only someone who manages all clients gets. */
export async function clientOptions(ctx:Context):Promise<{data?:ClientOptions;error?:LoadError}> {
  const [groups,members] = await Promise.all([groupCatalog(ctx),clientStaff(ctx)])
  const error = groups.error ?? members.error
  if (error || !groups.data || !members.data) return {error}
  return {data:{groups:groups.data as AccountGroup[],managers:members.data.map(({user_id,display_name})=>({id:user_id,name:display_name || 'Workspace member'}))}}
}

/** What a won deal fills in, or nothing when this person may not add a client from it. A deal that has a client goes to that client. */
async function fromDeal({db,workspace:{id:wid}}:Context,query:DirectoryQuery):Promise<ClientStart|undefined> {
  const ids = z.object({deal:z.uuid(),lead:z.uuid()}).safeParse(query)
  if (!ids.success) return
  const {data:lead} = await db.rpc('crm_record',{wid,lead:ids.data.lead,purpose:'read'})
  const deal = lead?.deals?.find(({id})=>id===ids.data.deal)
  if (deal?.stage!=='won') return
  if (deal.client) redirect(workspaceViewPath(wid,'accounts')+'?account='+deal.client)
  const contact = lead?.contact
  const phone = contact?.phone || contact?.hidden ? await db.rpc('crm_phone',{wid,kind:'lead',record:ids.data.lead}) : null
  return {deal:deal.id,lead:ids.data.lead,name:contact?.name ?? '',phone:phone?.error ? null : phone?.data ?? '',currency:deal.currency}
}

async function newClient(ctx:Context,query:DirectoryQuery) {
  const start = query.deal===undefined ? undefined : await fromDeal(ctx,query)
  if (query.new!=='1' && !start) return null
  const wid = ctx.workspace.id
  const [options,teams] = await Promise.all([clientOptions(ctx),clientList(ctx).then(async({data})=>{
    // The page of any client names every team. Without a client only an owner or admin can read them, so an MD chooses the teams of the first client after it is added.
    const client = data?.clients[0]?.id
    return client ? (await ctx.db.rpc('client_page',{wid,client})).data?.allTeams : (await ctx.db.rpc('crm_settings',{wid})).data?.teams
  })])
  return {start,options,teams:teams===null ? [] : teams?.map(({id,name})=>({id,name}))}
}

export async function Clients({ctx,query}:{ctx:Context;query:DirectoryQuery}) {
  const wid = ctx.workspace.id
  const manages = canManageAccounts(ctx.role)
  const canEdit = manages && ctx.sectionLevels.accounts!=='view'
  const canDelete = manages && ctx.sectionLevels.accounts==='full'
  const ownsGroups = canDelete && ctx.role==='owner'
  const [{data,error},groups,form,staff] = await Promise.all([clientList(ctx),ownsGroups ? groupCatalog(ctx) : null,canEdit ? newClient(ctx,query) : null,
    canEdit ? clientStaff(ctx) : null])
  const all = data?.clients ?? []
  const teams = [...new Map(all.flatMap(client=>client.teams).map(team=>[team.id,team.name]))].sort(([,a],[,b])=>a.localeCompare(b))
  const {q,status} = directoryFilters(query,clientStatuses)
  const health = directoryFilters({status:query.health},healthLabels).status
  const team = directoryFilters({status:query.team},Object.fromEntries(teams)).status
  // The database lists the clients by name. Active ones come first.
  const table = tableState(workspaceViewPath(wid,'accounts'),query,{filters:{q,status,health,team},sort:'status',
    sorts:['name','health','status','manager','contractEnd',...(manages ? ['people','seconds'] : [])]})
  const found = sortRows(all.filter(client=>(!status || client.status===status) && (!health || healthLevel(client.health)===health)
    && (!team || client.teams.some(({id})=>id===team)) && client.name.toLowerCase().includes(q.toLowerCase())),table.sort,sortValue)
  const {rows,page} = slicePage(found,table.page,table.size)
  const shown = {...table,page}, here:Record<string,string> = page>1 ? {page:String(page)} : {}
  const open = (more:Record<string,string>)=>table.path+'?'+new URLSearchParams({...table.params,...here,...more})
  const choice = (name:string,label:string,all:string,value:string,options:[string,string][])=><FormSelect name={name} label={label} hideLabel defaultValue={value}
    options={[{value:'',label:all},...options.map(([value,label])=>({value,label}))]}/>
  return <>
    <PageHeading title="Clients" description={manages ? 'How each client is doing, who looks after it and which teams work on it.' : 'The clients you work for.'}
      action={canEdit && <div className={styles.headingActions}>
        {data?.limits && <HealthLimits wid={wid} limits={data.limits}/>}
        <PendingLink prefetch={false} scroll={false} className={buttonVariants({size:'lg',className:'relative'})} href={open({new:'1'})}><Plus aria-hidden="true"/>New client</PendingLink>
      </div>}/>
    {form && (form.options.data ? <NewClient wid={wid} back={table.href(here)} market={ctx.listening} start={form.start} teams={form.teams} {...form.options.data}/>
      : <LoadFailure what="The form for a new client" error={form.options.error} from="New client"/>)}
    {groups && (groups.error ? <LoadFailure what="Client groups" error={groups.error} from="Client groups"/>
      : <ClientGroups wid={wid} groups={groups.data as AccountGroup[]} open={query.manageGroups==='1'}/>)}
    <TablePanel fill id="account-directory" label="Clients">
      <TableFilters label="Client filters" table={table}>
        <TableSearch label="Client name" placeholder="Search by client name" value={q}/>
        {choice('status','Status','All statuses',status,Object.entries(clientStatuses))}
        {choice('health','Health','Any health',health,Object.entries(healthLabels))}
        {teams.length>0 && choice('team','Team','All teams',team,teams)}
      </TableFilters>
      <DataTable label="Clients" table={shown} rows={rows} total={found.length}
        failure={(error || !data) && <LoadFailure what="Clients" error={error} from="Clients"/>}
        empty={all.length ? <Empty title="No matching clients">Try another name or clear the filters.</Empty>
          : <Empty title="No clients yet">{canEdit ? 'Add a client to give it an account manager, teams and a contract.' : 'The clients you work for will appear here.'}</Empty>}
        bulk={{noun:'client',rows:rows.filter(row=>row.canEdit).map(({id,name,status})=>({id,name,version:status})),bar:<BulkBar actions={[
          {label:'Set status',done:'updated',run:changeRecords.bind(null,wid,'setClientStatus'),
            options:Object.entries(clientStatuses).map(([value,label])=>({value,label}))},
          ...(staff?.data?.length ? [{label:'Assign person',done:'updated',run:changeRecords.bind(null,wid,'assignClients'),
            options:staff.data.map(({user_id,display_name})=>({value:user_id,label:display_name || 'Workspace member'}))}] : []),
          ...(canDelete ? [{label:'Delete',done:'deleted',run:changeRecords.bind(null,wid,'deleteClients'),
            confirm:'This is permanent. A client with linked work stays: set its status to Ended to keep its history.'}] : [])]}/>}}
        columns={columns({wid,canEdit,canDelete,manages,peak:Math.max(1,...all.map(row=>row.seconds ?? 0)),open:account=>open({account})})}/>
    </TablePanel>
  </>
}

const healthOrder = {risk:0,watch:1,good:2}, statusOrder = {active:0,paused:1,ended:2}
function sortValue(row:ClientRow,key:string) {
  const level = healthLevel(row.health)
  return key==='health' ? level && healthOrder[level] : key==='status' ? statusOrder[row.status] : key==='manager' ? row.manager?.name
    : row[key as 'name'|'contractEnd'|'people'|'seconds']
}

const hours = new Intl.NumberFormat('en',{maximumFractionDigits:1})
const none = (text:string)=><span className="text-muted-foreground">{text}</span>

function columns({wid,canEdit,canDelete,manages,peak,open}:{wid:string;canEdit:boolean;canDelete:boolean;manages:boolean;peak:number;open:(client:string)=>string}):Column<ClientRow>[] {
  return [
    {label:'Client',sort:'name',className:'@min-[50rem]:min-w-28! @min-[60rem]:min-w-32!',cell:({id,name,groupName})=><><Link prefetch={false} href={open(id)}><bdi>{name}</bdi></Link><small><bdi>{groupName}</bdi></small></>},
    {label:'Health',sort:'health',className:'@min-[50rem]:min-w-40! @min-[70rem]:min-w-64!',cell:({health})=>health ? <div className="grid justify-items-start gap-1.5"><ClientHealth rules={health} reasons/></div> : none('Not rated')},
    {label:'Status',sort:'status',className:'min-w-0!',cell:({status})=><ClientStatusBadge status={status}/>},
    {label:'Account manager',sort:'manager',className:'whitespace-normal!',cell:({manager})=>manager ? <bdi>{manager.name}</bdi> : none('Nobody yet')},
    {label:'Teams',className:'min-w-0! @min-[50rem]:min-w-16! @min-[60rem]:min-w-20!',cell:({teams})=>teams.length ? <bdi>{teams.map(team=>team.name).join(', ')}</bdi> : none('No teams')},
    {label:'Contract end',sort:'contractEnd',className:'min-w-0! @min-[60rem]:min-w-27! whitespace-normal!',cell:({contractEnd})=>contractEnd ? <time className="whitespace-nowrap" dateTime={contractEnd}>{dayText(contractEnd,'UTC')}</time> : none('No date')},
    // A narrow table has no room for the number of people. It is also on the page of the client.
    ...(manages ? [{label:'People',sort:'people',className:'min-w-0! @min-[50rem]:@max-[60rem]:hidden!',cell:({people})=>people},
      {label:'Hours (30 days)',sort:'seconds',className:'min-w-0! whitespace-normal!',cell:({seconds=0})=><span className={directory.hours}>{hours.format(seconds/3600)} h
        <span aria-hidden="true"><span style={{width:seconds/peak*100+'%'}}/></span></span>}] satisfies Column<ClientRow>[] : []),
    ...(canEdit ? [{label:'Manage',corner:true,cell:({id,name})=><div className={directory.actions}>
      <Link prefetch={false} className={buttonVariants({variant:'ghost',size:'icon'})} href={open(id)+'&tab=people'} title="Assign people" aria-label={'Assign people to '+name}>
        <UserPlus aria-hidden="true"/></Link>
      {canDelete && <DeleteRecordDialog kind="client" name={name} size="icon" description="Set the status of a client with linked work to Ended to keep its history."
        action={deleteDirectoryRecord.bind(null,wid,'client',id)}/>}</div>}] satisfies Column<ClientRow>[] : []),
  ]
}

export const ClientStatusBadge = ({status}:Pick<ClientRow,'status'>)=>
  <span className="badge">{clientStatuses[status]}</span>

function GroupEditor({wid,group}:{wid:string;group?:AccountGroup}) {
  return <DetailSheet title={group ? 'Edit client group' : 'Create client group'} description={group?.name ?? 'Groups sort the clients in time logging and reports.'}
    label={group ? <><Pencil aria-hidden="true"/>Edit</> : <><Plus aria-hidden="true"/>Create group</>}
    accessibleLabel={group ? 'Edit group '+group.name : undefined} primary={!group} triggerVariant="ghost">
    <RecordEditForm action={saveAccountGroup.bind(null,wid)} submitLabel={group ? 'Save group' : 'Create group'}>
      {group && <input type="hidden" name="group" value={group.code}/>}
      <Field label="Group name"><Input name="name" defaultValue={group?.name} required maxLength={100}/></Field>
    </RecordEditForm>
  </DetailSheet>
}

function ClientGroups({wid,groups,open}:{wid:string;groups:AccountGroup[];open:boolean}) {
  return <details id="account-groups" className={'panel create-panel '+styles.groupPanel} suppressHydrationWarning open={open || !groups.length || undefined}>
    <summary><ChevronDown size={16} aria-hidden="true"/> Client groups</summary>
    <div className={styles.groupHeader}><GroupEditor key={groups.length} wid={wid}/></div>
    {groups.length ? <ul className={styles.groupList} aria-label="Client groups">
      {groups.map(group=><li key={group.code}>
        <span dir="auto">{group.name}</span>
        <div className={styles.rowActions}>
          <GroupEditor key={group.name} wid={wid} group={group}/>
          <DeleteRecordDialog kind="group" name={group.name} description="Move the clients in this group to another group first."
            action={deleteDirectoryRecord.bind(null,wid,'group',group.code)}/>
        </div>
      </li>)}
    </ul> : <Empty title="No client groups">Create a group before you add clients.</Empty>}
  </details>
}
