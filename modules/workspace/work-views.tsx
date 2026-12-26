import { Suspense, type ComponentProps, type ReactNode } from 'react'
import { BulkBar, type BulkAction } from '@/components/bulk-actions'
import { bulkLoading, DataTable, TableFilters, TablePanel, TableSearch, type Column } from '@/components/data-table'
import { LoadFailure } from '@/components/load-failure'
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
import { ChevronDown, Columns3, List, Pencil, Plus, SlidersHorizontal } from 'lucide-react'
import { PageHeading } from '@/components/page-heading'
import { Empty, Field } from '@/components/fields'
import { Submit } from '@/components/submit'
import { Pagination } from '@/components/pagination'
import { DatePickerField } from '@/components/ui/date-picker'
import { FormSelect } from '@/components/ui/filter-select'
import { changeRecords } from './bulk-changes'
import { canReviewTaskAssignee, managers, priorities, sourceAdmins, taskMoves, taskStates, type Role } from './contracts'
import { DirectorySelect } from './directory-select'
import { projectDirectory, projectById, projectSorts, type Project, type Task } from './data'
import { TaskBoard } from './task-board'
import { TaskAssignee } from './task-assignee'
import { AssigneePicker } from './assignee-picker'
import { moveWorkspaceTask, workspaceAction } from './actions'
import { assignTask, createTask, deleteTask, reviewTask } from './task-actions'
import { requireWorkspace } from './session'
import { workspaceViewPath } from './navigation'
import { TaskCreationForm, TaskDestination, TaskStatusControl } from './task-controls'
import { TaskProgress } from './task-progress'
import { loadTaskWorkspace, type TaskWorkspace } from './task-workspace'
import { TaskReview } from './task-review'
import { TaskStatus } from './task-status'
import { ProfileAvatar } from './profile-avatar-image'
import { DetailSheet } from './detail-sheet'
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

function ProjectFields({ item }: { item?: Project }) {
  return <>
    <Field label="Project name"><input required maxLength={100} name="name" defaultValue={item?.name}/></Field>
    <Field label="Primary brand"><input maxLength={100} name="brand" defaultValue={item?.brand}/></Field>
    <Field label="Description"><textarea maxLength={2000} name="description" rows={2} defaultValue={item?.description}/></Field>
  </>
}

export async function Projects({ctx,query}: {ctx:Context;query:DirectoryQuery}) {
  const id = z.uuid().safeParse(query.project)
  if (query.project!==undefined && !id.success) notFound()
  const {q}=directoryFilters(query)
  const wid = ctx.workspace.id
  const table=tableState(workspaceViewPath(wid,'projects'),query,{sorts:projectSorts,sort:'name',filters:{q}})
  const canCreate = managers.includes(ctx.role) && ctx.sectionLevels.projects !== 'view'
  if (id.success) {
    const items=await projectById(ctx,id.data)
    if (!items.length) notFound()
    return <>
      <PageHeading title={items[0].name} description="Project details"
        action={<Link className={buttonVariants({variant:'outline',size:'lg'})} href={table.href(table.page>1 ? {page:String(table.page)} : {})}>Back to projects</Link>}/>
      <TablePanel label="Project directory"><DataTable label="Projects" table={table} rows={items} columns={projectColumns(ctx)}/></TablePanel>
    </>
  }
  const listing=projectDirectory(ctx,table,q)
  return <>
    <PageHeading title="Projects" description="Find a project, its primary brand and the work it covers."
      action={canCreate && <DetailSheet title="Create project" primary description="Set up a project for tasks, campaigns and listening sources."
        label={<><Plus aria-hidden="true"/>Create project</>}>
        <form className="form-grid single" action={workspaceAction.bind(null,wid,'project')}>
          <ProjectFields/>
          <div className="form-actions"><Submit>Create project</Submit></div>
        </form>
      </DetailSheet>}/>
    <TablePanel fill label="Project directory">
      <TableFilters label="Project directory" table={table}><TableSearch label="Project name" placeholder="Search by project name" value={q}/></TableFilters>
      <Suspense key={table.href({page:String(table.page)})} fallback={<DataTable label="Projects" table={table} columns={projectColumns(ctx,table)} bulk={canDeleteProjects(ctx) ? bulkLoading : undefined}/>}>
        <ProjectRows ctx={ctx} listing={listing} table={table} empty={q ? <Empty title="No matching projects">Try another name or clear the search.</Empty>
          : <Empty title="No projects yet">{canCreate?'Create a project to organize tasks and campaigns.':'Projects will appear here when your team adds them.'}</Empty>}/>
      </Suspense>
    </TablePanel>
  </>
}

async function ProjectRows({ctx,listing,table,empty}:{ctx:Context;listing:ReturnType<typeof projectDirectory>;table:TableState;empty:ReactNode}) {
  const {rows,total,page,error}=await listing
  const shown={...table,page}
  return <DataTable label="Projects" table={shown} rows={rows} total={total} empty={empty} columns={projectColumns(ctx,shown)}
    failure={error && <LoadFailure what="Projects" error={error} from="Projects"/>}
    bulk={canDeleteProjects(ctx) ? {noun:'project',rows:rows.map(({id,name})=>({id,name})),bar:<BulkBar actions={[{label:'Delete',done:'deleted',
      run:changeRecords.bind(null,ctx.workspace.id,'deleteProjects'),confirm:'This is permanent. A project must be empty: one that still has work stays.'}]}/>} : undefined}/>
}

const canDeleteProjects=(ctx:Context)=>sourceAdmins.includes(ctx.role) && ctx.sectionLevels.projects==='full'

// Without a table state it describes one project on its own page: nothing to sort by or open.
function projectColumns(ctx:Context,table?:TableState):Column<Project>[] {
  const wid=ctx.workspace.id, level=ctx.sectionLevels.projects
  return [
    {label:'Project',sort:table && 'name',cell:({id,name})=>table ? <Link prefetch={false}
      href={table.path+'?'+new URLSearchParams({...table.params,...(table.page>1 ? {page:String(table.page)} : {}),project:id})}><bdi>{name}</bdi></Link> : <bdi>{name}</bdi>},
    {label:'Primary brand',sort:table && 'brand',cell:({brand})=><bdi>{brand||'Not set'}</bdi>},
    {label:'Description',wide:true,className:directoryStyles.description,cell:({description})=><bdi>{description||'No description'}</bdi>},
    ...(sourceAdmins.includes(ctx.role) && level!=='view' ? [{label:'Manage',wide:true,className:directoryStyles.manage,cell:(item:Project)=>
      <div className={directoryStyles.actions}>
        <DetailSheet title="Edit project" description={item.name} label={<><Pencil aria-hidden="true"/>Edit</>}
          triggerVariant="ghost" accessibleLabel={'Edit project '+item.name}>
          <RecordEditForm action={editWorkspaceProject.bind(null,wid,item.id)}><ProjectFields item={item}/></RecordEditForm>
        </DetailSheet>
        {level==='full' && <DeleteRecordDialog kind="project" name={item.name} action={deleteWorkspaceRecord.bind(null,wid,'project',item.id)}/>}
      </div>}] : []),
  ]
}

export async function Tasks({ctx,query}: {ctx:Context;query:DirectoryQuery}) {
  const work = await loadTaskWorkspace(ctx,query)
  const { mine, board, companyScope, personalOnly, person, canCreate, progressError, progressViewRows, sourceId, source, view, table } = work
  const selected = work.selected && (await work.listing).rows[0]
  if (work.selected && !selected) notFound()
  const hasTime = ctx.features.includes('time')
  const filtered = Boolean(person || table.clear)
  const rows = <Suspense key={table.href({page:String(table.page)})} fallback={board ? <p className="p-4 text-sm" role="status">Loading tasks…</p>
    : <DataTable<TaskRow> label="Task list" table={table} columns={taskColumns({work,hasTime,actions:canCreate})}
      bulk={canCreate && !work.selected ? bulkLoading : undefined}/>}><TaskRows work={work} ctx={ctx} filtered={filtered}/></Suspense>
  if (selected) return <>
    <PageHeading title={selected.title} description="Task details" action={<Link className={buttonVariants({variant:'outline'})} href={table.path}>All tasks</Link>}/>
    <TablePanel label="Task">{rows}</TablePanel>
  </>
  return <>
    <PageHeading title={mine?'My tasks':'Tasks'} description={mine ? 'See your assignments, progress and review feedback.' :
      ctx.role==='md' ? 'Track each department and review work assigned to department heads.' :
      companyScope ? 'Track assignments and progress across this workspace.' :
      'Track your department’s work and review tasks assigned to your team.'}
      action={<nav aria-label="Task layout" className="segmented task-layout">
        <Link href={view({layout:''})} aria-current={board?undefined:'page'}><List size={15} aria-hidden="true"/>List</Link>
        <Link href={view({layout:'board'})} aria-current={board?'page':undefined}><Columns3 size={15} aria-hidden="true"/>Board</Link>
      </nav>}/>
    {(!personalOnly || hasTime) && <div className="task-toolbar">
      {!personalOnly && <nav aria-label="Task assignment filter" className="segmented">
        <Link href={view({mine:''})} aria-current={mine?undefined:'page'}>{companyScope ? 'Workspace tasks' : 'Department tasks'}</Link>
        <Link href={view({mine:'1',person:'',department:''})} aria-current={mine?'page':undefined}>My tasks</Link>
      </nav>}
      {hasTime && <div className={styles.unit}><LoggedTimeControl/></div>}
    </div>}
    {person && <div className={styles.filtered}><span>Assigned to</span>{displayPerson(work,person)}
      <Link className="quiet-link" href={view({person:''})}>Clear assignee</Link>
    </div>}
    {sourceId && !source && <p className="notice warning" role="status">The source signal is unavailable.</p>}
    {canCreate && <NewTask work={work} open={query.create==='1'} suggest={!filtered && !progressError && !progressViewRows.length}/>}
    {progressError ? <p className="notice warning" role="status">Task progress is temporarily unavailable.</p>
      : <TaskProgress rows={progressViewRows} mine={mine} person={person}/>}
    <TablePanel fill={!board} id="task-list" label={board ? 'Tasks by status' : 'Tasks'}>
      <TableFilters label="Task filters" table={table}>
        <TableSearch label="Task title" placeholder="Search by task title" value={work.q}/>
        {companyScope && !mine && <FormSelect key={work.viewDepartment} label="Department" name="department" hideLabel defaultValue={work.viewDepartment ?? ''}
          options={[{value:'',label:'All departments'},...work.departments.map(item=>({value:item.code,label:item.name}))]}/>}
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

function NewTask({work,open,suggest}: {work:TaskWorkspace; open:boolean; suggest:boolean}) {
  const {hasProjects,hasAccounts,source,sourceId,projectRows,clientOptions,wid,person,signalPath,assignmentOptions} = work
  if (!hasProjects && !hasAccounts && !source) return null
  const hasDestination = projectRows.length>0 || clientOptions.length>0
  return <details className={'panel create-panel '+styles.creation} id="new-task" suppressHydrationWarning open={open || (suggest && hasDestination)}>
    <summary><Plus size={17} aria-hidden="true"/> Add task<ChevronDown className="ms-auto" size={15} aria-hidden="true"/></summary>
    {source || hasDestination ? <TaskCreationForm action={createTask.bind(null,wid)}>
      {source && <div className="form-actions">
        <input type="hidden" name="signal_id" value={sourceId}/><input type="hidden" name="project_id" value={source.project_id}/>
        <Link className="quiet-link" href={signalPath+'?id='+source.id}>Source signal</Link>
        {source.content && <p dir="auto">{source.content.slice(0,220)}</p>}
      </div>}
      <div className={styles.creationWide}><Field label="Task title"><input name="title" maxLength={160} required/></Field></div>
      {!source && <TaskDestination wid={wid} projects={projectRows} clients={clientOptions}/>}
      <FormSelect label="Priority" name="priority" defaultValue="normal"
        options={priorities.map(value=>({value,label:value[0].toUpperCase()+value.slice(1)}))}/>
      <DatePickerField label="Due date" name="due_on"/>
      <AssigneePicker label="Assignee" name="assignee" options={assignmentOptions}
        defaultValue={assignmentOptions.some(option=>option.id===person) ? person : undefined}/>
      <div className={styles.creationWide}><Field label="Description"><textarea name="description" maxLength={3000} rows={2}/></Field></div>
    </TaskCreationForm> : <p className="form-empty">Add a project or an active client account before creating a task.
      {hasProjects && <> <Link className="quiet-link" href={workspaceViewPath(wid,'projects')}>Go to projects</Link></>}
      {hasAccounts && <> <Link className="quiet-link" href={workspaceViewPath(wid,'accounts')}>Go to client accounts</Link></>}
    </p>}
  </details>
}

async function TaskRows({work,ctx,filtered}: {work:TaskWorkspace; filtered:boolean; ctx:Context}) {
  const {rows:items,total,page,projectName,photos,reviewsReady,durationError,error} = await work.listing
  const {wid,mine,board} = work
  const table = {...work.table,page}
  const move = moveWorkspaceTask.bind(null,wid)
  const rows = items.map(task=>{
    const canManage = canManageTask(work,task)
    const own = task.assignee===ctx.user
    const canMove = ctx.sectionLevels.tasks!=='view' && (canManage || (own && !['viewer','md'].includes(ctx.role)))
    return {
      ...task,canManage,
      loggedTime:ctx.features.includes('time') ? <LoggedTime seconds={task.logged_seconds} unit={work.display}/> : null,
      destination:task.project_id ? projectName.get(task.project_id) ?? 'Project'
        : work.clientName.get(task.client_account_id ?? '') ?? 'Client account',
      assignee:renderAssignment({...work,photos},task,canManage),
      due:task.due_on,
      source:task.signal_id && ctx.listening ? <Link className="quiet-link task-source" href={work.signalPath+'?id='+task.signal_id}>Source signal</Link> : null,
      canMove,
      moves:canMove ? taskMoves[task.status].filter(next=>canManage ? next!=='approved' || !own : ['todo','doing','review'].includes(next)) : [],
      review:reviewsReady ? renderTaskReview(work,ctx,task) : null,
      removal:ctx.sectionLevels.tasks==='full' && canManage ? <DeleteRecordDialog kind="task" name={task.title} size="icon"
        description="Saved time entries are kept." action={deleteTask.bind(null,wid,task.id)}/> : null,
    }
  })
  const failure = durationError ? <p className="notice warning" role="alert">{durationError}</p> : error && <LoadFailure what="Tasks" error={error} from="Tasks"/>
  const empty = <Empty title={filtered ? 'No matching tasks' : 'No tasks yet'}>{filtered ? 'Change or clear the filters.'
    : mine ? 'New assignments will appear here.' : 'Tasks for this workspace will appear here.'}</Empty>
  if (board) return failure || (!rows.length ? <section className="panel">{empty}</section> : <>
    <TaskBoard moveAction={move} tasks={rows}/>
    {total>table.size && <Pagination label="Task pages" page={page} size={table.size} total={total} href={next=>table.href({page:String(next)})+'#task-list'}/>}
  </>)
  const change=(kind:'assignTasks'|'moveTasks'|'deleteTasks')=>changeRecords.bind(null,wid,kind)
  const statuses=new Set(rows.flatMap(task=>task.moves))
  const actions:BulkAction[]=[
    ...(rows.some(task=>task.canManage) ? [{label:'Assign to',done:'updated',run:change('assignTasks'),
      options:[{value:'',label:'Unassigned'},...work.assignmentOptions.map(({id,name})=>({value:id,label:name}))]}] : []),
    ...(statuses.size ? [{label:'Move to',done:'moved',run:change('moveTasks'),options:[...statuses].map(value=>({value,label:taskStates[value]}))}] : []),
    ...(rows.some(task=>task.removal) ? [{label:'Delete',done:'deleted',run:change('deleteTasks'),confirm:'This is permanent. Saved time entries are kept.'}] : []),
  ]
  return <DataTable label="Task list" anchor="task" table={table} rows={rows} total={work.selected ? undefined : total} failure={failure} empty={empty}
    bulk={work.selected ? undefined : {noun:'task',bar:<BulkBar actions={actions}/>,
      rows:rows.filter(task=>task.canManage || task.moves.length || task.removal).map(({id,title})=>({id,name:title}))}}
    columns={taskColumns({work,move,hasTime:ctx.features.includes('time'),actions:rows.some(task=>task.canMove || task.review || task.removal)})}/>
}

type TaskRow = Omit<Task,'assignee'|'review_note'> & {loggedTime:ReactNode;destination:string;assignee:ReactNode;due:string|null;source:ReactNode
  canMove:boolean;moves:Task['status'][];review:ReactNode;removal:ReactNode}

function taskColumns({work,move,hasTime,actions}:{work:TaskWorkspace;move?:ComponentProps<typeof TaskStatusControl>['action'];hasTime:boolean;actions:boolean}):Column<TaskRow>[] {
  const sort=(key:string)=>work.selected ? undefined : key
  return [
    {label:'Task',sort:sort('title'),className:styles.listTask,cell:task=><>
      <bdi>{task.title}</bdi>
      {task.description && <small dir="auto">{task.description}</small>}
      <span className={styles.listTaskMeta}>
        <span className={styles.listPriority}><span className={'status-dot '+task.priority} aria-hidden="true"/>
          {task.priority.charAt(0).toUpperCase()+task.priority.slice(1)} priority
        </span>
        {task.source}
      </span>
    </>},
    {label:'Linked to',cell:task=><bdi>{task.destination}</bdi>},
    {label:'Status',sort:sort('status'),cell:task=><TaskStatus status={task.status}/>},
    {label:'Assignee',className:styles.listAssignee,cell:task=>task.assignee},
    {label:'Due',sort:sort('due_on'),className:styles.listDue,cell:({due})=>due ? <time dateTime={due}>{due}</time> : 'No due date'},
    ...(hasTime ? [{label:'Logged time',sort:sort('logged_seconds'),cell:(task:TaskRow)=>task.loggedTime}] : []),
    ...(actions ? [{label:'Actions',wide:true,className:styles.listActions,cell:(task:TaskRow)=><div className={directoryStyles.actions}>
      {task.canMove && move && <TaskStatusControl task={task.id} title={task.title} status={task.status} moves={task.moves} action={move}/>}
      {task.review}
      {task.removal}
    </div>}] : []),
  ]
}

function canManageTask({canCreate,membersById,canAssign}:TaskWorkspace, task:Task) {
  if (!canCreate) return false
  if (!task.assignee) return true
  const assignee = membersById.get(task.assignee)
  return Boolean(assignee && canAssign(assignee))
}

function renderTaskReview({membersById,wid}:TaskWorkspace,ctx:Context,task:Task) {
  const member = task.assignee && membersById.get(task.assignee)
  const allowed = ctx.sectionLevels.tasks!=='view' && member && task.assignee!==ctx.user && ['review','approved','done'].includes(task.status)
    && canReviewTaskAssignee(ctx.role,ctx.department,member.member_role as Role,member.department_code)
  if (!task.review_note && !task.review_rating && !allowed) return null
  return <TaskReview task={task}
    rate={allowed && task.assignee ? reviewTask.bind(null,wid,task.id,task.assignee,false) : undefined}
    returnTask={allowed && task.assignee && task.status!=='done' ? reviewTask.bind(null,wid,task.id,task.assignee,true) : undefined}/>
}

function renderAssignment(work:TaskWorkspace,task:Task,canManage:boolean) {
  if (!canManage) return displayPerson(work,task.assignee)
  return <TaskAssignee title={task.title} assignee={task.assignee} label={work.memberLabel(task.assignee)}
    photoUrl={task.assignee ? work.photos.get(task.assignee) : undefined}
    options={work.assignmentOptions} action={assignTask.bind(null,work.wid,task.id)}/>
}
