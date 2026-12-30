import { Suspense, type ComponentProps, type ReactNode } from 'react'
import { BulkBar, type BulkAction } from '@/components/bulk-actions'
import { bulkLoading, DataTable, FixedTable, TableFilters, TablePanel, TableSearch, type Column } from '@/components/data-table'
import { LoadFailure } from '@/components/load-failure'
import { StarRating } from '@/components/star-rating'
import { clockText, daysLate, formatPortalDate, formatPortalTime, portalWallTime } from '@/lib/portal-time'
import { tableState, type TableState } from '@/lib/table-state'
import { LoggedTime } from './logged-time-value'
import { LoggedTimeControl } from './logged-time-control'
import { DurationFields } from './duration-fields'
import { durationQueryParams } from './duration-filter'
import { periods,reviewStates } from './time-management'
import { z } from 'zod'
import { buttonVariants } from '@/components/ui/button'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, ArrowUpRight, ChevronDown, Columns3, List, Pencil, Plus, SlidersHorizontal } from 'lucide-react'
import { PageHeading } from '@/components/page-heading'
import { Empty, Field } from '@/components/fields'
import { Submit } from '@/components/submit'
import { Pagination } from '@/components/pagination'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { changeRecords } from './bulk-changes'
import { closedTasks, isPersonalTaskRole, managers, priorities, sourceAdmins, taskStates } from './contracts'
import { DirectorySelect } from './directory-select'
import { memberProfiles } from './member-profiles'
import { clientChoices, type ClientChoice } from './client-data'
import { askedClient, projectDirectory, projectById, projectSorts, type Project, type Task } from './data'
import { TaskBoard } from './task-board'
import { TaskAssignee } from './task-assignee'
import { AssigneePicker } from './assignee-picker'
import { moveWorkspaceTask, workspaceAction } from './actions'
import { assignTask, changeTask, createTask, deleteTask, reviewTask } from './task-actions'
import { requireWorkspace } from './session'
import { workspaceViewPath } from './navigation'
import { TaskCreationForm, TaskDestination, TaskDue, TaskEditForm, TaskStatusControl } from './task-controls'
import { TaskProgress } from './task-progress'
import { loadTaskWorkspace, type TaskWorkspace } from './task-workspace'
import { TaskReview, type ReviewedTask } from './task-review'
import { taskRights, taskRisk } from './task-rules'
import { TaskStatus } from './task-status'
import { TaskThread, TaskThreadLoading } from './task-thread'
import { ProfileAvatar } from './profile-avatar-image'
import { DetailSheet } from './detail-sheet'
import { postTask } from './post-task'
import { deleteWorkspaceRecord, editWorkspaceProject } from './record-actions'
import { DeleteRecordDialog, RecordEditForm } from './record-controls'
import { directoryFilters, type DirectoryQuery } from './directory-filters'
import directoryStyles from './directory.module.css'
import styles from './task-review.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

export function ProjectField({ items,wid }: {items: Pick<Project,'id'|'name'>[];wid:string}) {
  return <DirectorySelect wid={wid} scope="projects" name="project_id" placeholder="Select project"
    items={items.slice(0,100)} more={items.length>100}/>
}

type ClientOption = Pick<ClientChoice,'id'|'name'|'ended'>
/** Narrows a list to one client. Stays away while there are no clients to choose from. */
export function ClientFilter({clients,value,hideLabel}:{clients:ClientOption[];value:string;hideLabel?:boolean}) {
  if (!clients.length && !value) return null
  return <FormSelect className="w-52!" label="Client" name="client" hideLabel={hideLabel} defaultValue={value} options={[{value:'',label:'All clients'},
    ...clients.map(({id,name,ended})=>({value:id,label:ended ? name+' (ended)' : name})),
    ...(value && !clients.some(({id})=>id===value) ? [{value,label:'Selected client'}] : [])]}/>
}

function ProjectFields({ item, clients }: { item?: Project; clients: ClientChoice[] }) {
  const current = item?.client_id, brand = !current && item?.brand, active = clients.filter(({ended})=>!ended)
  const name = clients.find(({id})=>id===current)?.name
  return <>
    <Field label="Project name"><Input required maxLength={100} name="name" defaultValue={item?.name}/></Field>
    {(clients.length>0 || brand) && <div className="min-w-0">
      {clients.length>0 && <FormSelect label="Client" name="client_id" defaultValue={current ?? ''} aria-describedby={brand ? 'brand-'+item.id : undefined}
        options={[{value:'',label:'No client'},...active.map(({id,name})=>({value:id,label:name})),
          ...(current && !active.some(({id})=>id===current) ? [{value:current,label:'Current client'+(name ? ': '+name : '')}] : [])]}/>}
      {brand && <p id={'brand-'+item.id} className="mt-1.5 text-xs text-muted-foreground wrap-anywhere">Old brand name: <bdi>{brand}</bdi></p>}
    </div>}
    <Field label="Description"><Textarea maxLength={2000} name="description" rows={2} defaultValue={item?.description}/></Field>
  </>
}

export async function Projects({ctx,query}: {ctx:Context;query:DirectoryQuery}) {
  const id = z.uuid().safeParse(query.project)
  if (query.project!==undefined && !id.success) notFound()
  const {q}=directoryFilters(query)
  const client=askedClient(query)
  const wid = ctx.workspace.id
  const table=tableState(workspaceViewPath(wid,'projects'),query,{sorts:projectSorts,sort:'name',filters:{q,client}})
  const canCreate = managers.includes(ctx.role) && ctx.sectionLevels.projects !== 'view'
  if (id.success) {
    const [items,clients]=await Promise.all([projectById(ctx,id.data),clientChoices(ctx)])
    if (!items.length) notFound()
    return <>
      <PageHeading title={items[0].name} description="Project details"
        action={<Link className={buttonVariants({variant:'outline',size:'lg'})} href={table.href(table.page>1 ? {page:String(table.page)} : {})}>Back to projects</Link>}/>
      <TablePanel label="Project directory"><DataTable label="Projects" table={table} rows={items} columns={projectColumns(ctx,clients)}/></TablePanel>
    </>
  }
  const listing=projectDirectory(ctx,table,q,client)
  const clients=await clientChoices(ctx)
  return <>
    <PageHeading title="Projects" description="Find a project, its client and the work it covers."
      action={canCreate && <DetailSheet title="Create project" primary description="Set up a project for tasks, campaigns and listening sources."
        label={<><Plus aria-hidden="true"/>Create project</>}>
        <form className="form-grid single" action={workspaceAction.bind(null,wid,'project')}>
          <ProjectFields clients={clients}/>
          <div className="form-actions"><Submit>Create project</Submit></div>
        </form>
      </DetailSheet>}/>
    <TablePanel fill label="Project directory">
      <TableFilters label="Project directory" table={table}><TableSearch label="Project name" placeholder="Search by project name" value={q}/>
        <ClientFilter clients={clients} value={client} hideLabel/></TableFilters>
      <Suspense key={table.href({page:String(table.page)})} fallback={<DataTable label="Projects" table={table} columns={projectColumns(ctx,clients,table)} bulk={canDeleteProjects(ctx) ? bulkLoading : undefined}/>}>
        <ProjectRows ctx={ctx} clients={clients} listing={listing} table={table} empty={table.clear ? <Empty title="No matching projects">Change or clear the filters.</Empty>
          : <Empty title="No projects yet">{canCreate?'Create a project to organize tasks and campaigns.':'Projects will appear here when your team adds them.'}</Empty>}/>
      </Suspense>
    </TablePanel>
  </>
}

async function ProjectRows({ctx,clients,listing,table,empty}:{ctx:Context;clients:ClientChoice[];listing:ReturnType<typeof projectDirectory>;table:TableState;empty:ReactNode}) {
  const {rows,total,page,error}=await listing
  const shown={...table,page}
  return <DataTable label="Projects" table={shown} rows={rows} total={total} empty={empty} columns={projectColumns(ctx,clients,shown)}
    failure={error && <LoadFailure what="Projects" error={error} from="Projects"/>}
    bulk={canDeleteProjects(ctx) ? {noun:'project',rows:rows.map(({id,name})=>({id,name})),bar:<BulkBar actions={[{label:'Delete',done:'deleted',
      run:changeRecords.bind(null,ctx.workspace.id,'deleteProjects'),confirm:'This is permanent. A project must be empty: one that still has work stays.'}]}/>} : undefined}/>
}

const canDeleteProjects=(ctx:Context)=>sourceAdmins.includes(ctx.role) && ctx.sectionLevels.projects==='full'

// Without a table state it describes one project on its own page: nothing to sort by or open.
function projectColumns(ctx:Context,clients:ClientChoice[],table?:TableState):Column<Project>[] {
  const wid=ctx.workspace.id, level=ctx.sectionLevels.projects
  return [
    {label:'Project',sort:table && 'name',cell:({id,name})=>table ? <Link prefetch={false}
      href={table.path+'?'+new URLSearchParams({...table.params,...(table.page>1 ? {page:String(table.page)} : {}),project:id})}><bdi>{name}</bdi></Link> : <bdi>{name}</bdi>},
    {label:'Client',cell:({client_id:client,brand})=>{
      const name=clients.find(({id})=>id===client)?.name
      return name ? <Link prefetch={false} href={workspaceViewPath(wid,'accounts')+'?account='+client}><bdi>{name}</bdi></Link>
        : <><span className="text-muted-foreground">{client ? 'Unavailable' : 'No client'}</span>{!client && brand && <small>Old brand name: <bdi>{brand}</bdi></small>}</>
    }},
    {label:'Description',wide:true,className:directoryStyles.description,cell:({description})=><bdi>{description||'No description'}</bdi>},
    ...(sourceAdmins.includes(ctx.role) && level!=='view' ? [{label:'Manage',corner:true,cell:(item:Project)=>
      <div className={directoryStyles.actions}>
        <DetailSheet title="Edit project" description={item.name} label={<><Pencil aria-hidden="true"/>Edit</>}
          triggerVariant="ghost" accessibleLabel={'Edit project '+item.name}>
          <RecordEditForm action={editWorkspaceProject.bind(null,wid,item.id,item.client_id)}><ProjectFields item={item} clients={clients}/></RecordEditForm>
        </DetailSheet>
        {level==='full' && <DeleteRecordDialog kind="project" name={item.name} action={deleteWorkspaceRecord.bind(null,wid,'project',item.id)}/>}
      </div>}] : []),
  ]
}

export async function Tasks({ctx,query}: {ctx:Context;query:DirectoryQuery}) {
  const work = await loadTaskWorkspace(ctx,query)
  if (work.selected) return <SelectedTask work={work} ctx={ctx}/>
  const { mine, board, companyScope, personalOnly, person, canCreate, progressError, progressViewRows, sourceId, source, view, table } = work
  const hasTime = ctx.features.includes('time')
  const rows = <Suspense key={table.href({page:String(table.page)})} fallback={board ? <p className="p-4 text-sm" role="status">Loading tasks…</p>
    : <DataTable<TaskRow> label="Task list" table={table} columns={taskColumns({hasTime,actions:canCreate})}
      bulk={canCreate ? bulkLoading : undefined}/>}><TaskRows work={work} ctx={ctx} filtered={Boolean(person || table.clear)}/></Suspense>
  return <>
    <PageHeading title={mine?'My tasks':'Tasks'} description={mine ? 'See your assignments, progress and review feedback.' :
      ctx.role==='md' ? 'Track each department and review work assigned to department heads.' :
      companyScope ? 'Track assignments and progress across this workspace.' :
      ctx.role==='viewer' ? ctx.department ? 'Follow the tasks of your department.' : 'You see tasks when an administrator gives you a department.' :
      isPersonalTaskRole(ctx.role) ? 'Follow the work of your sales team, give tasks and review them.' :
      'Track your department’s work and review tasks assigned to your team.'}
      action={<div className={styles.actions}>
        <nav aria-label="Task layout" className="segmented task-layout">
          <Link href={view({layout:''})} aria-current={board?undefined:'page'}><List size={15} aria-hidden="true"/>List</Link>
          <Link href={view({layout:'board'})} aria-current={board?'page':undefined}><Columns3 size={15} aria-hidden="true"/>Board</Link>
        </nav>
        {canCreate && <NewTask work={work} me={ctx.user} open={query.create==='1'}/>}
      </div>}/>
    <div className="task-toolbar">
      {!personalOnly && <nav aria-label="Task assignment filter" className="segmented">
        <Link href={view({mine:''})} aria-current={mine?undefined:'page'}>{companyScope ? 'Workspace tasks' : isPersonalTaskRole(ctx.role) ? 'Team tasks' : 'Department tasks'}</Link>
        <Link href={view({mine:'1',person:'',department:''})} aria-current={mine?'page':undefined}>My tasks</Link>
      </nav>}
      {progressError ? <p role="status">Task progress is temporarily unavailable.</p>
        : <TaskProgress rows={progressViewRows} mine={mine} person={person}/>}
      {hasTime && <LoggedTimeControl/>}
    </div>
    {person && <div className={styles.filtered}><span>Assigned to</span>{displayPerson(work,person)}
      <Link className="quiet-link" href={view({person:''})}>Clear assignee</Link>
    </div>}
    {sourceId && !source && <p className="notice warning" role="status">The source signal is unavailable.</p>}
    <TablePanel fill={!board} id="task-list" label={board ? 'Tasks by status' : 'Tasks'}>
      <TableFilters label="Task filters" table={table}>
        <TableSearch label="Task title" placeholder="Search by task title" value={work.q}/>
        {companyScope && !mine && <FormSelect key={work.viewDepartment} label="Department" name="department" hideLabel defaultValue={work.viewDepartment ?? ''}
          options={[{value:'',label:'All departments'},...work.departments.map(item=>({value:item.code,label:item.name}))]}/>}
        <ClientFilter clients={work.clientFilter} value={work.client} hideLabel/>
        <FormSelect label="Status" name="state" hideLabel defaultValue={work.open ? 'open' : ''}
          options={[{value:'',label:'All tasks'},{value:'open',label:'Open tasks'}]}/>
        {hasTime && <details className={styles.timeFilters} open={work.timeFiltered} key={String(work.timeFiltered)}>
          <summary><SlidersHorizontal size={15} aria-hidden="true"/>{work.timeFiltered ? 'Time filters applied' : 'Time filters'}<ChevronDown size={15} aria-hidden="true"/></summary>
          <div>
            <FormSelect label="Logged time period" name="taskPeriod" defaultValue={typeof query.taskPeriod==='string' ? query.taskPeriod : 'all'}
              options={Object.entries(periods).map(([value,label])=>({value,label}))}/>
            <FormSelect label="Time review status" name="taskReview" defaultValue={typeof query.taskReview==='string' ? query.taskReview : 'all'}
              options={[{value:'all',label:'All statuses'},...Object.entries(reviewStates).map(([value,label])=>({value,label}))]}/>
            <DurationFields key={JSON.stringify(durationQueryParams(query))} query={query}/>
          </div>
        </details>}
      </TableFilters>
      {!board && rows}
    </TablePanel>
    {board && rows}
  </>
}

function displayPerson({memberLabel,photos}:Pick<TaskWorkspace,'memberLabel'|'photos'>, id: string | null) {
  const label = memberLabel(id)
  return <span className={styles.member}>
    {id && <ProfileAvatar initial={label} photoUrl={photos.get(id)} size={24}/>}<bdi>{label}</bdi>
  </span>
}

const leadPath = (wid:string,lead:string) => workspaceViewPath(wid,'crmLeads')+'?lead='+lead

function NewTask({work,me,open}: {work:TaskWorkspace; me:string; open:boolean}) {
  const {source,sourceId,lead,askedLead,projectRows,campaignRows,clientOptions,wid,person,signalPath,assignmentOptions,operator,manager,table} = work
  const signal = signalPath+'?id='+sourceId
  const onlyMe = !operator && assignmentOptions.length===1 && assignmentOptions[0].id===me
  return <DetailSheet key={String(open)} defaultOpen={open} primary title="Add task" description={onlyMe ? 'Say what you have to do and by when.' : 'Say what has to be done, who does it and by when.'}
    label={<><Plus aria-hidden="true"/>Add task</>}>
    <TaskCreationForm action={createTask.bind(null,wid)} signal={source ? signal : undefined} goTo={source ? table.href({}) : lead && leadPath(wid,lead.id)}>
      {source && <div className="form-actions">
        <input type="hidden" name="signal_id" value={sourceId}/><input type="hidden" name="project_id" value={source.project_id}/>
        <Link className="quiet-link" href={signal}>Open in Signals</Link>
        {source.content && <p dir="auto">{source.content.slice(0,220)}</p>}
      </div>}
      {askedLead && !lead && <p className={'notice warning '+styles.creationWide} role="status">This lead was deleted, or you may not open it. The task will not be linked to it.</p>}
      <TaskFields task={source ? postTask(source) : undefined}>{lead ? <div className={styles.creationWide+' '+styles.actions}>
        <input type="hidden" name="lead_id" value={lead.id}/>{lead.deal && <input type="hidden" name="deal_id" value={lead.deal.id}/>}
        <p>About the lead <bdi>{lead.name}</bdi>{lead.deal && <>, deal <bdi>{lead.deal.name}</bdi></>}</p>
        <Link className="quiet-link" href={leadPath(wid,lead.id)}>Back to the lead</Link>
      </div> : !source && <TaskDestination wid={wid} projects={projectRows} campaigns={campaignRows} clients={clientOptions}/>}</TaskFields>
      {onlyMe ? <input type="hidden" name="assignee" value={me}/> : <div className={styles.creationWide}><AssigneePicker label="Assignee" name="assignee" options={assignmentOptions} required={!operator}
        defaultValue={[manager,person,operator ? undefined : me].find(id=>assignmentOptions.some(option=>option.id===id))}/></div>}
    </TaskCreationForm>
  </DetailSheet>
}

/** What a new task and a saved one ask. */
function TaskFields({task,children}:{task?:Partial<Pick<Task,'title'|'description'|'priority'|'due_on'|'due_time'>>;children?:ReactNode}) {
  return <>
    <div className={styles.creationWide}><Field label="Task title"><Input name="title" maxLength={160} required defaultValue={task?.title} dir="auto"/></Field></div>
    <div className={styles.creationWide}><Field label="Description"><Textarea name="description" maxLength={3000} rows={4} defaultValue={task?.description} dir="auto"/></Field></div>
    {children}
    <FormSelect label="Priority" name="priority" defaultValue={task?.priority ?? 'normal'}
      options={priorities.map(value=>({value,label:priorityLabel(value)}))}/>
    <TaskDue date={task?.due_on ?? undefined} time={task?.due_time?.slice(0,5)}/>
  </>
}

const priorityLabel = (value:string) => value.charAt(0).toUpperCase()+value.slice(1)

/** What this person may see and change on each task of a page. A row has room for icons only. */
function taskRows(work:TaskWorkspace,ctx:Context,{rows,projectName,campaignName,photos,links,leads}:Awaited<TaskWorkspace['listing']>,icon:boolean) {
  const {wid,table,membersById} = work
  const viewer = {user:ctx.user,role:ctx.role,department:ctx.department,level:ctx.sectionLevels.tasks,team:work.team}
  const today = portalWallTime(new Date()).day, list = {...table.params,...(table.page>1 ? {page:String(table.page)} : {})}
  // The id of the lead stays here: only who may open the lead gets its address.
  return rows.map(({lead_id,...task})=>{
    const {give,moves,review,sendBack,edit,remove} = taskRights(viewer,task,task.assignee ? membersById.get(task.assignee) : undefined)
    const known = leads[task.id]
    const linked = {
      project:task.project_id && (projectName.get(task.project_id) ?? 'Linked project'),
      client:task.client_account_id && (work.clientName.get(task.client_account_id) ?? 'Linked client'),
      campaign:task.campaign_id && (campaignName.get(task.campaign_id) ?? 'Linked campaign'),
      privateLead:!!lead_id && !known,
      lead:known && {name:known.name || 'Lead',deal:known.deal,href:leadPath(wid,known.lead)},
    }
    const risk = taskRisk(task.risk,task.due_on,today)
    return {
      ...task,...linked,give,moves,edit,
      href:table.path+'?'+new URLSearchParams({...list,task:task.id}),
      links:Object.values(linked).some(Boolean) ? <TaskLinks {...linked}/> : null,
      loggedTime:ctx.features.includes('time') ? <LoggedTime seconds={task.logged_seconds} unit={work.display}/> : null,
      assignee:renderAssignment({...work,photos},task,give),
      due:<DueDate due={task.due_on} time={task.due_time} status={task.status} today={today}/>,
      risk:risk && <span className={styles.risk}><span className="badge normal-case!">{risk.level} risk</span><small>{risk.reason}</small></span>,
      // The database gives the link only to the assignee and to people who may read the post.
      source:links[task.id] ? <a className="quiet-link" href={links[task.id]} rel="noreferrer" target="_blank">Open the post <ArrowUpRight size={14} aria-hidden="true"/></a> : null,
      review:renderTaskReview(wid,task,{review,sendBack},icon),
      removal:remove ? <DeleteRecordDialog kind="task" name={task.title} size={icon ? 'icon' : 'default'}
        description={alsoDeleted} action={deleteTask.bind(null,wid,task.id,work.selected ? list : null)}/> : null,
    }
  })
}
type TaskRow = ReturnType<typeof taskRows>[number]
const alsoDeleted = 'Comments and files are deleted too. Saved time entries are kept.'

/** What a task is about, in one line. Nothing here is drawn for a task without a link. */
function TaskLinks({project,client,campaign,privateLead,lead}:Pick<TaskRow,'project'|'client'|'campaign'|'privateLead'|'lead'>) {
  return <>
    {(project || client) && <bdi>{project || client}</bdi>}
    {campaign && <span>Campaign: <bdi>{campaign}</bdi></span>}
    {privateLead && <span>Private lead</span>}
    {lead && <span>Lead: <Link className="quiet-link" prefetch={false} draggable={false} href={lead.href}><bdi>{lead.name}</bdi></Link>{lead.deal && <> · <bdi>{lead.deal}</bdi></>}</span>}
  </>
}

function DueDate({due,time,status,today}:{due:string|null;time:string|null;status:Task['status'];today:string}) {
  if (!due) return <span className="text-muted-foreground">No due date</span>
  const late = closedTasks.includes(status) ? '' : daysLate(due,today)
  return <span className={styles.due} data-late={!!late || undefined}>
    <time dateTime={time ? due+'T'+time.slice(0,5) : due}>{formatPortalDate(due,due.slice(0,4)===today.slice(0,4))}{time && ', '+clockText(time)}</time>
    {late ? <small>{late}</small> : due===today && <small>Today</small>}
  </span>
}

async function TaskRows({work,ctx,filtered}: {work:TaskWorkspace; filtered:boolean; ctx:Context}) {
  const listing = await work.listing
  const {total,page,durationError,error} = listing
  const {wid,mine,board} = work
  // The list can answer with its first page when it became shorter.
  const table = {...work.table,page}
  const move = moveWorkspaceTask.bind(null,wid)
  const rows = taskRows({...work,table},ctx,listing,!board)
  const failure = durationError ? <p className="notice warning" role="alert">{durationError}</p> : error && <LoadFailure what="Tasks" error={error} from="Tasks"/>
  const empty = <Empty title={filtered ? 'No matching tasks' : 'No tasks yet'}>{filtered ? 'Change or clear the filters.'
    : mine ? work.canCreate ? 'New assignments appear here. Use Add task for your own work.' : 'New assignments will appear here.' : work.canCreate ? 'Use Add task to plan the first one.' : 'Tasks that you may see will appear here.'}</Empty>
  if (board) return failure || (!rows.length ? <section className="panel">{empty}</section> : <>
    <TaskBoard moveAction={move} tasks={rows.map(({id,title,status,href,links,assignee,review,removal,source,due,risk,loggedTime,priority,moves})=>
      ({id,title,status,href,links,assignee,review,removal,source,due,risk,loggedTime,priority,moves}))}/>
    {total>table.size && <Pagination label="Task pages" page={page} size={table.size} total={total} href={next=>table.href({page:String(next)})+'#task-list'}/>}
  </>)
  const change=(kind:'assignTasks'|'moveTasks'|'deleteTasks')=>changeRecords.bind(null,wid,kind)
  const statuses=new Set(rows.flatMap(task=>task.moves))
  const actions:BulkAction[]=[
    ...(rows.some(task=>task.give) ? [{label:'Assign to',done:'updated',run:change('assignTasks'),
      options:[...(work.operator ? [{value:'',label:'Unassigned'}] : []),...work.assignmentOptions.map(({id,name})=>({value:id,label:name}))]}] : []),
    ...(statuses.size ? [{label:'Move to',done:'moved',run:change('moveTasks'),options:[...statuses].map(value=>({value,label:taskStates[value]}))}] : []),
    ...(rows.some(task=>task.removal) ? [{label:'Delete',done:'deleted',run:change('deleteTasks'),confirm:'This is permanent. '+alsoDeleted}] : []),
  ]
  return <DataTable label="Task list" anchor="task" table={table} rows={rows} total={total} failure={failure} empty={empty}
    bulk={{noun:'task',bar:<BulkBar actions={actions}/>,
      rows:rows.filter(task=>task.give || task.moves.length || task.removal).map(({id,title})=>({id,name:title}))}}
    columns={taskColumns({move,hasTime:ctx.features.includes('time'),actions:rows.some(task=>task.moves.length || task.review || task.removal)})}/>
}

function taskColumns({move,hasTime,actions}:{move?:ComponentProps<typeof TaskStatusControl>['action'];hasTime:boolean;actions:boolean}):Column<TaskRow>[] {
  return [
    {label:'Task',sort:'title',className:styles.listTask,cell:task=><>
      <Link prefetch={false} href={task.href}><bdi>{task.title}</bdi></Link>
      <span className={styles.listTaskMeta}>
        <Priority value={task.priority}/>{task.links}{task.source}
      </span>
    </>},
    {label:'Status',sort:'status',cell:task=><div className={styles.listStatus}><TaskStatus status={task.status}/>
      {!!task.review_rating && <StarRating rating={task.review_rating}/>}</div>},
    {label:'Assignee',className:styles.listAssignee,cell:task=>task.assignee},
    {label:'Due',sort:'due_on',cell:({due})=>due},
    {label:'Risk',sort:'-risk',className:styles.listRisk,cell:({risk})=>risk},
    ...(hasTime ? [{label:'Logged time',sort:'logged_seconds',className:styles.listTime,cell:(task:TaskRow)=>task.loggedTime}] : []),
    ...(actions ? [{label:'Actions',corner:true,className:styles.listActions,cell:(task:TaskRow)=><div className={directoryStyles.actions}>
      {move && <TaskStatusControl task={task.id} title={task.title} status={task.status} moves={task.moves} action={move} iconOnly/>}
      {task.review}
      {task.removal}
    </div>}] : []),
  ]
}

const Priority = ({value}:{value:string}) => <span className={styles.listPriority}><span className={'status-dot '+value} aria-hidden="true"/>
  {priorityLabel(value)} priority</span>

/** One task on its own page: what to do on the left, where it stands on the right. */
async function SelectedTask({work,ctx}:{work:TaskWorkspace;ctx:Context}) {
  const [listing,clients] = await Promise.all([work.listing,clientChoices(ctx)])
  const {table,wid} = work
  const [task] = taskRows(work,ctx,listing,false)
  const back = <Link className={buttonVariants({variant:'outline',size:'lg'})} href={table.href(table.page>1 ? {page:String(table.page)} : {})}><ArrowLeft aria-hidden="true"/>Back to tasks</Link>
  if (listing.error) return <><PageHeading title="Task" description="Task details" action={back}/>
    <section className="panel"><LoadFailure what="The task" error={listing.error} from="Task"/></section></>
  if (!task) notFound()
  const {project,client,campaign,privateLead,lead} = task
  // A viewer reads no posts, and a post can be without a link of its own.
  const inSignals = ctx.listening && ctx.role!=='viewer'
  const facts = [
    ['Project',project,ctx.features.includes('projects') && workspaceViewPath(wid,'projects')+'?project='+task.project_id],
    ['Client',client,clients.some(({id})=>id===task.client_account_id) && workspaceViewPath(wid,'accounts')+'?account='+task.client_account_id],
    ['Campaign',campaign],['Lead',privateLead ? 'Private lead' : lead?.name,lead?.href],['Deal',lead?.deal],
  ] as const
  return <>
    <PageHeading title={task.title} description={facts.flatMap(([kind,name])=>name ? [name==='Private lead' ? name : kind+' · '+name] : []).join(', ')} action={back}/>
    <div className={directoryStyles.record} id={'task-'+task.id}>
      <div className={directoryStyles.recordMain}>
        <section className="panel" aria-labelledby="task-description">
          <header className="panel-header"><h2 id="task-description">Description</h2></header>
          <p className={styles.recordText} dir="auto">{task.description || <span className="text-muted-foreground">No description was added.</span>}</p>
        </section>
        {task.review_note && <section className="panel" aria-labelledby="task-feedback">
          <header className="panel-header"><h2 id="task-feedback">Latest feedback</h2>
            {task.reviewed_at && <small className="text-muted-foreground"><time dateTime={task.reviewed_at}>{formatPortalTime(task.reviewed_at)}</time></small>}</header>
          <p className={styles.recordText} dir="auto">{task.review_note}</p>
        </section>}
        <Suspense fallback={<TaskThreadLoading/>}><TaskThread ctx={ctx} task={task.id} aboutLead={privateLead || !!lead}/></Suspense>
        {ctx.features.includes('time') && <Suspense fallback={<section className="panel"><p className={styles.recordText} role="status">Loading time entries…</p></section>}>
          <TaskTime work={work} ctx={ctx} task={task.id}/>
        </Suspense>}
      </div>
      <aside className={'panel '+directoryStyles.recordInfo+' '+styles.taskFacts} aria-label="Task details">
        <div className={styles.recordStatus}><TaskStatus status={task.status}/>
          {!!task.review_rating && !task.review && <StarRating rating={task.review_rating}/>}</div>
        {(task.moves.length>0 || task.review || task.edit) && <div className={styles.recordStatus}>
          <TaskStatusControl task={task.id} title={task.title} status={task.status} moves={task.moves} action={moveWorkspaceTask.bind(null,wid)}/>
          {task.review}
          {task.edit && <DetailSheet title="Edit task" description={task.title} triggerSize="default" label={<><Pencil aria-hidden="true"/>Edit task</>}>
            <TaskEditForm action={changeTask.bind(null,wid,task.id)} task={{title:task.title,description:task.description,priority:task.priority,due_on:task.due_on,due_time:task.due_time?.slice(0,5)}}><TaskFields task={task}/></TaskEditForm>
          </DetailSheet>}
        </div>}
        <dl className={directoryStyles.facts}>
          <div><dt>Assignee</dt><dd>{task.assignee}</dd></div>
          <div><dt>Due</dt><dd>{task.due}</dd></div>
          {task.risk && <div><dt>Risk</dt><dd>{task.risk}</dd></div>}
          <div><dt>Priority</dt><dd><Priority value={task.priority}/></dd></div>
          {facts.map(([kind,name,href])=>name && <div key={kind}><dt>{kind}</dt><dd>{href ? <Link className="quiet-link" href={href}><bdi>{name}</bdi></Link> : <bdi>{name}</bdi>}</dd></div>)}
          {task.loggedTime && <div><dt>Logged time</dt><dd>{task.loggedTime}</dd></div>}
          {task.signal_id && (task.source || inSignals) && <div><dt>Created from</dt><dd>{task.source}
            {inSignals && <Link className="quiet-link" href={work.signalPath+'?id='+task.signal_id}>Open in Signals</Link>}</dd></div>}
        </dl>
        {task.removal && <div className={styles.recordRemoval}>{task.removal}</div>}
      </aside>
    </div>
  </>
}

const entriesShown = 20
async function TaskTime({work,ctx,task}:{work:TaskWorkspace;ctx:Context;task:string}) {
  // The database shows each person the entries they may read: their own, or also those of the people they review.
  const {data,error,count} = await ctx.db.from('time_entries').select('id,user_id,note,ended_at,elapsed_seconds,review_status,entry_kind',{count:'exact'})
    .eq('workspace_id',work.wid).eq('task_id',task).eq('state','stopped').order('ended_at',{ascending:false}).order('id').limit(entriesShown)
  // Whoever reads the hours of the whole workspace also finds those of people who left. The profiles hold only current members.
  const names = data && (sourceAdmins.includes(ctx.role) || ctx.role==='md')
    ? await memberProfiles(ctx,data.flatMap(({user_id})=>work.membersById.has(user_id) ? [] : [user_id])).catch(()=>null) : null
  return <section className="panel" aria-labelledby="task-time">
    <header className="panel-header"><div><h2 id="task-time">Time entries</h2>
      {!!count && count>entriesShown && <p>The latest {entriesShown} of {count}.</p>}</div></header>
    {error ? <LoadFailure what="Time entries" error={error} from="Task time entries"/>
      : !data.length ? <p className={styles.recordText}><span className="text-muted-foreground">No saved time that you can see yet.</span></p>
      : <FixedTable label="Time entries">
        <thead><tr><th scope="col">Work</th><th scope="col">Logged by</th><th scope="col">Duration</th><th scope="col">Review</th></tr></thead>
        <tbody>{data.map(entry=><tr key={entry.id}>
          <th scope="row"><bdi>{entry.note || (entry.entry_kind==='meeting' ? 'Meeting' : 'Task work')}</bdi>
            {entry.ended_at && <small><time dateTime={entry.ended_at}>{formatPortalTime(entry.ended_at)}</time></small>}</th>
          <td>{names && !names.has(entry.user_id) && !work.membersById.has(entry.user_id) ? 'Former member'
            : names?.get(entry.user_id)?.display_name || displayPerson(work,entry.user_id)}</td>
          <td><LoggedTime seconds={entry.elapsed_seconds} unit={work.display}/></td>
          <td><span className={'badge '+(entry.review_status==='approved' ? 'badge-green' : '')}>{reviewStates[entry.review_status as keyof typeof reviewStates] ?? entry.review_status}</span></td>
        </tr>)}</tbody>
      </FixedTable>}
  </section>
}

function renderTaskReview(wid:string,{id,assignee,title,status,review_rating,review_note,reviewed_at}:ReviewedTask & Pick<Task,'id'|'assignee'>,
  {review,sendBack}:{review:boolean;sendBack:boolean},icon:boolean) {
  if (!review_note && !review && (icon || !review_rating)) return null
  return <TaskReview task={{title,status,review_rating,review_note,reviewed_at}} icon={icon}
    rate={review && assignee ? reviewTask.bind(null,wid,id,assignee,false) : undefined}
    returnTask={sendBack && assignee ? reviewTask.bind(null,wid,id,assignee,true) : undefined}/>
}

function renderAssignment(work:TaskWorkspace,task:Pick<Task,'id'|'title'|'assignee'>,give:boolean) {
  if (!give) return displayPerson(work,task.assignee)
  return <TaskAssignee title={task.title} assignee={task.assignee} label={work.memberLabel(task.assignee)}
    photoUrl={task.assignee ? work.photos.get(task.assignee) : undefined} required={!work.operator}
    options={work.assignmentOptions} action={assignTask.bind(null,work.wid,task.id)}/>
}
