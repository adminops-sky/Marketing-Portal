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
import { canReviewTaskAssignee, managers, priorities, sourceAdmins, taskMoves, type Role } from './contracts'
import { DirectorySelect } from './directory-select'
import { projectDirectory, projectById, type Project, type Task } from './data'
import { TaskBoard } from './task-board'
import { TaskAssignee } from './task-assignee'
import { AssigneePicker } from './assignee-picker'
import { moveWorkspaceTask, workspaceAction } from './actions'
import { assignTask, createTask, deleteTask, reviewTask } from './task-actions'
import { requireWorkspace } from './session'
import { workspaceViewPath } from './navigation'
import { TaskCreationForm, TaskDepartmentFilter, TaskDestination, TaskStatusControl } from './task-controls'
import { TaskProgress } from './task-progress'
import { loadTaskWorkspace, type TaskFilters } from './task-workspace'
import { TaskReview } from './task-review'
import { TaskStatus } from './task-status'
import { ProfileAvatar } from './profile-avatar-image'
import { DetailSheet } from './detail-sheet'
import { deleteWorkspaceRecord, editWorkspaceProject } from './record-actions'
import { DeleteRecordDialog, RecordEditForm } from './record-controls'
import { DirectoryFilters, directoryFilters, type DirectoryQuery } from './directory-filters'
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
  const filters=directoryFilters(query)
  const directory = id.success ? null : await projectDirectory(ctx,query.page,filters.q)
  const items = directory?.rows ?? await projectById(ctx,id.data!)
  if (id.success && !items.length) notFound()
  const wid = ctx.workspace.id
  const path=workspaceViewPath(wid,'projects')
  const page=directory?.page ?? (typeof query.page==='string' && /^[1-9]\d{0,4}$/.test(query.page)?Number(query.page):1)
  const listing=(n:number,project?:string)=>{
    const params=new URLSearchParams(filters.params)
    if(n>1)params.set('page',String(n))
    if(project)params.set('project',project)
    return path+(params.size?'?'+params:'')
  }
  const canCreate = managers.includes(ctx.role) && ctx.sectionLevels.projects !== 'view'
  const canEdit = sourceAdmins.includes(ctx.role) && ctx.sectionLevels.projects !== 'view'
  return <>
    <PageHeading title={id.success ? items[0].name : 'Projects'}
      description={id.success ? 'Project details' : 'Find a project, its primary brand and the work it covers.'}
      action={id.success ? <Link className={buttonVariants({variant:'outline',size:'lg'})} href={listing(page)}>Back to projects</Link>
        : canCreate && <DetailSheet title="Create project" primary description="Set up a project for tasks, campaigns and listening sources."
          label={<><Plus aria-hidden="true"/>Create project</>}>
          <form className="form-grid single" action={workspaceAction.bind(null,wid,'project')}>
            <ProjectFields/>
            <div className="form-actions"><Submit>Create project</Submit></div>
          </form>
        </DetailSheet>}/>
    <section className={'panel '+directoryStyles.panel} aria-label="Project directory">
      {directory && <DirectoryFilters path={path} kind="Project" {...filters}/>}
      {items.length ? <table className={directoryStyles.records} aria-label="Projects" role="table">
        <thead role="rowgroup"><tr role="row">
          <th scope="col" role="columnheader">Project</th><th scope="col" role="columnheader">Primary brand</th>
          <th scope="col" role="columnheader">Description</th>
          {canEdit && <th scope="col" role="columnheader" className={directoryStyles.end}>Manage</th>}
        </tr></thead>
        <tbody role="rowgroup">{items.map(item=><tr key={item.id} role="row">
          <th scope="row" role="rowheader">{id.success ? <bdi>{item.name}</bdi> :
            <Link prefetch={false} href={listing(page,item.id)}><bdi>{item.name}</bdi></Link>}</th>
          <td role="cell"><span aria-hidden="true" className={directoryStyles.label}>Primary brand</span><bdi>{item.brand||'Not set'}</bdi></td>
          <td role="cell" className={directoryStyles.description}><bdi>{item.description||'No description'}</bdi></td>
          {canEdit && <td role="cell" className={directoryStyles.manage}><div className={directoryStyles.actions}>
            <DetailSheet title="Edit project" description={item.name} label={<><Pencil aria-hidden="true"/>Edit</>}
              triggerVariant="ghost" accessibleLabel={'Edit project '+item.name}>
              <RecordEditForm action={editWorkspaceProject.bind(null,wid,item.id)}><ProjectFields item={item}/></RecordEditForm>
            </DetailSheet>
            {ctx.sectionLevels.projects === 'full' && <DeleteRecordDialog kind="project" name={item.name}
              action={deleteWorkspaceRecord.bind(null,wid,'project',item.id)}/>}
          </div></td>}
        </tr>)}</tbody>
      </table> : filters.q ? <Empty title="No matching projects">Try another name or clear the search.</Empty>
        : <Empty title="No projects yet">{canCreate?'Create a project to organize tasks and campaigns.':'Projects will appear here when your team adds them.'}</Empty>}
      {directory && (page>1 || directory.hasNext) && <Pagination label="Project pages" page={page}
        hasNext={directory.hasNext} href={n=>listing(n)}/>}
    </section>
  </>
}

type TaskWorkspace = Awaited<ReturnType<typeof loadTaskWorkspace>>

export async function Tasks({ ctx, create, ...filters }: TaskFilters & { ctx:Context; create:boolean }) {
  const work = await loadTaskWorkspace(ctx,filters)
  const { mine, companyScope, person, canCreate, progressError, progressViewRows, sourceId, source } = work
  const { layout } = filters
  const timeFiltered = Boolean((work.timeQuery.duration && work.timeQuery.duration!=='any') ||
    (work.timeQuery.taskPeriod && work.timeQuery.taskPeriod!=='all') ||
    (work.timeQuery.taskReview && work.timeQuery.taskReview!=='all'))
  const filtered=Boolean(person || work.viewDepartment || (work.timeQuery.duration && work.timeQuery.duration!=='any'))
  if (work.selected && !work.items.length) notFound()
  return <>
    <PageHeading title={work.selected ? work.items[0].title : mine?'My tasks':'Tasks'} description={mine ? 'See your assignments, progress and review feedback.' :
      ctx.role==='md' ? 'Track each department and review work assigned to department heads.' :
      companyScope ? 'Track assignments and progress across this workspace.' :
      'Track your department’s work and review tasks assigned to your team.'}
      action={work.selected ? <Link className={buttonVariants({variant:'outline'})} href={work.path}>All tasks</Link> : <TaskLayout work={work} layout={layout}/>}/>
    {!work.selected && <TaskFiltersBar work={work} layout={layout}/>}
    {ctx.features.includes('time') && <section className={styles.timeTools} aria-label="Task logged time">
      <LoggedTimeControl/>
      {!work.selected && <details open={timeFiltered} key={String(timeFiltered)}>
        <summary><SlidersHorizontal size={15} aria-hidden="true"/>
          {timeFiltered ? 'Time filters applied' : 'Time filters'}<ChevronDown size={15} aria-hidden="true"/>
        </summary>
        <form method="get" action={work.path+'#task-list'} aria-label="Filter task logged time">
          <input type="hidden" name="layout" value={layout}/>
          {work.mine && <input type="hidden" name="mine" value="1"/>}
          {work.person && <input type="hidden" name="person" value={work.person}/>}
          {work.viewDepartment && <input type="hidden" name="department" value={work.viewDepartment}/>}
          <input type="hidden" name="display" value={work.display}/>
          <FormSelect label="Logged time period" name="taskPeriod"
            defaultValue={typeof work.timeQuery.taskPeriod==='string' ? work.timeQuery.taskPeriod : 'all'}
            options={Object.entries(periods).map(([value,label])=>({value,label}))}/>
          <FormSelect label="Time review status" name="taskReview"
            defaultValue={typeof work.timeQuery.taskReview==='string' ? work.timeQuery.taskReview : 'all'}
            options={[{value:'all',label:'All statuses'},...Object.entries(reviewStates).map(([value,label])=>({value,label}))]}/>
          <DurationFields key={JSON.stringify(durationQueryParams(work.timeQuery))} query={work.timeQuery}/>
          <div className={styles.filterActions}>
            <button type="submit" className={buttonVariants({variant:'outline',size:'lg'})}>Apply time filters</button>
            <Link href={work.path+'?'+new URLSearchParams({layout,display:work.display,...(work.mine?{mine:'1'}:{}),
            ...(work.person?{person:work.person}:{}),...(work.viewDepartment?{department:work.viewDepartment}:{})})+'#task-list'}
            className={buttonVariants({variant:'ghost',size:'lg'})}>Reset time filters</Link>
          </div>
        </form>
      </details>}
    </section>}
    {person && <div className={styles.filtered}><span>Assigned to</span>{displayPerson(work,person)}
      <Link className="quiet-link" href={work.view(layout==='board',false)}>Clear assignee</Link>
    </div>}
    {sourceId && !source && <p className="notice warning" role="status">The source signal is unavailable.</p>}
    {canCreate && !work.selected && <NewTask work={work} open={create} suggest={!filtered && !work.items.length && !work.taskPage.durationError}/>}
    {!work.selected && (progressError ? <p className="notice warning" role="status">Task progress is temporarily unavailable.</p>
      : <TaskProgress rows={progressViewRows} mine={mine} person={person}/>)}
    <TaskResults filtered={filtered} work={work} ctx={ctx} layout={layout}/>
  </>
}

function displayPerson({memberLabel,photos}:TaskWorkspace, id: string | null) {
  const label = memberLabel(id)
  return <span className={styles.member}>
    {id && <ProfileAvatar initial={label} photoUrl={photos.get(id)} size={24}/>}<bdi>{label}</bdi>
  </span>
}

function TaskLayout({work:{view,mine,person},layout}: {work:TaskWorkspace; layout:TaskFilters['layout']}) {
  return <nav aria-label="Task layout" className="segmented task-layout">
    <Link href={view(false,mine,1,person)} aria-current={layout==='list'?'page':undefined}><List size={15} aria-hidden="true"/>List</Link>
    <Link href={view(true,mine,1,person)} aria-current={layout==='board'?'page':undefined}><Columns3 size={15} aria-hidden="true"/>Board</Link>
  </nav>
}

function TaskFiltersBar({work,layout}: {work:TaskWorkspace; layout:TaskFilters['layout']}) {
  const {personalOnly,companyScope,mine,view,path,viewDepartment,departments} = work
  if (personalOnly) return null
  return <div className="task-toolbar">
    <nav aria-label="Task assignment filter" className="segmented">
      <Link href={view(layout==='board',false)} aria-current={!mine?'page':undefined}>{companyScope ? 'Workspace tasks' : 'Department tasks'}</Link>
      <Link href={view(layout==='board',true)} aria-current={mine?'page':undefined}>My tasks</Link>
    </nav>
    {companyScope && !mine && <TaskDepartmentFilter key={viewDepartment} path={path} layout={layout} selected={viewDepartment} departments={departments}
      preserved={{...durationQueryParams(work.timeQuery),display:work.display,...Object.fromEntries(['taskPeriod','taskReview'].flatMap(key=>
        typeof work.timeQuery[key]==='string' ? [[key,work.timeQuery[key]]] : []))}}/>}
  </div>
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

function TaskResults({work,ctx,layout,filtered}: {work:TaskWorkspace; filtered:boolean; ctx:Context; layout:TaskFilters['layout']}) {
  const {wid,items,path,person,mine,page,size,view,taskPage} = work
  const move = moveWorkspaceTask.bind(null,wid)
  const board = layout==='board'
  const rows = items.map(task=>{
    const canManage = canManageTask(work,task)
    const own = task.assignee===ctx.user
    const canMove = ctx.sectionLevels.tasks!=='view' && (canManage || (own && !['viewer','md'].includes(ctx.role)))
    return {
      ...task,
      loggedTime:ctx.features.includes('time') ? <LoggedTime seconds={task.logged_seconds} unit={work.display}/> : null,
      destination:task.project_id ? work.projectName.get(task.project_id) ?? 'Project'
        : work.clientName.get(task.client_account_id ?? '') ?? 'Client account',
      assignee:renderAssignment(work,task,canManage),
      due:task.due_on,
      source:task.signal_id && ctx.listening ? <Link className="quiet-link task-source" href={work.signalPath+'?id='+task.signal_id}>Source signal</Link> : null,
      canMove,
      moves:canMove ? taskMoves[task.status].filter(next=>canManage ? next!=='approved' || !own : ['todo','doing','review'].includes(next)) : [],
      review:renderTaskReview(work,ctx,task),
      removal:ctx.sectionLevels.tasks==='full' && canManage ? <DeleteRecordDialog kind="task" name={task.title} size="sm"
        description="Saved time entries are kept." action={deleteTask.bind(null,wid,task.id)}/> : null,
    }
  })
  const showActions = rows.some(task=>task.canMove || task.review || task.removal)
  return <div id="task-list">
    {taskPage.durationError && <p className="notice warning" role="alert">{taskPage.durationError}</p>}
    {taskPage.durationError ? null : !rows.length ? <section className="panel"><Empty title={filtered ? 'No matching tasks' : 'No tasks yet'}>
      {filtered ? <>No tasks match these filters. <Link className="quiet-link" href={path+(board?'?layout=board':'')}>Clear filters</Link></>
        : mine ? 'New assignments will appear here.' : 'Tasks for this workspace will appear here.'}
    </Empty></section> : board ? <TaskBoard moveAction={move} tasks={rows}/> :
      <section className={`panel task-table ${styles.taskList}`}>
        <table className={styles.listTable} role="table" aria-label="Task list">
          <thead role="rowgroup"><tr role="row">
            <th scope="col" role="columnheader">Task</th>
            <th scope="col" role="columnheader" className={styles.listProject}>Linked to</th>
            <th scope="col" role="columnheader" className={styles.listStatus}>Status</th>
            <th scope="col" role="columnheader" className={styles.listAssignee}>Assignee</th>
            <th scope="col" role="columnheader" className={styles.listDue}>Due</th>
            {ctx.features.includes('time') && <th scope="col" role="columnheader" className={styles.listLogged}>Logged time</th>}
            {showActions && <th scope="col" role="columnheader" className={styles.listActionCell}>Actions</th>}
          </tr></thead>
          <tbody role="rowgroup">{rows.map(task=><tr key={task.id} id={'task-'+task.id} role="row">
            <th scope="row" role="rowheader" className={styles.listTask}>
              <bdi className={styles.listTitle}>{task.title}</bdi>
              {task.description && <small className={styles.listDescription} dir="auto">{task.description}</small>}
              <div className={styles.listTaskMeta}>
                <span className={styles.listPriority}><span className={'status-dot '+task.priority} aria-hidden="true"/>
                  {task.priority.charAt(0).toUpperCase()+task.priority.slice(1)} priority
                </span>
                {task.source}
              </div>
            </th>
            <td role="cell"><span className={styles.listLabel} aria-hidden="true">Linked to</span><bdi>{task.destination}</bdi></td>
            <td role="cell"><span className={styles.listLabel} aria-hidden="true">Status</span><TaskStatus status={task.status}/></td>
            <td role="cell"><span className={styles.listLabel} aria-hidden="true">Assignee</span>{task.assignee}</td>
            <td role="cell" className={styles.listDue}>
              <span className={styles.listLabel} aria-hidden="true">Due</span>{task.due ? <time dateTime={task.due}>{task.due}</time> : 'No due date'}
            </td>
            {task.loggedTime && <td role="cell"><span className={styles.listLabel} aria-hidden="true">Logged time</span>{task.loggedTime}</td>}
            {showActions && <td role="cell" className={styles.listActionCell}>
              {(task.canMove || task.review || task.removal) && <div className={styles.listActions}>
                {task.canMove && <TaskStatusControl task={task.id} title={task.title} status={task.status} moves={task.moves} action={move}/>}
                {task.review}
                {task.removal}
              </div>}
            </td>}
          </tr>)}</tbody>
        </table>
      </section>}
    {taskPage.total>size && <Pagination label="Task pages" page={page} size={size} total={taskPage.total} href={n=>view(board,mine,n,person)+'#task-list'}/>}
  </div>
}

function canManageTask({canCreate,membersById,canAssign}:TaskWorkspace, task:Task) {
  if (!canCreate) return false
  if (!task.assignee) return true
  const assignee = membersById.get(task.assignee)
  return Boolean(assignee && canAssign(assignee))
}

function renderTaskReview({taskPage,membersById,wid}:TaskWorkspace,ctx:Context,task:Task) {
  if (!taskPage.reviewsReady) return null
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
