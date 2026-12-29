import { notFound } from 'next/navigation'
import 'server-only'
import { z } from 'zod'
import { canAssignTaskTo, isPersonalTaskRole, taskOperators, type Role } from './contracts'
import { tableState } from '@/lib/table-state'
import { directoryFilters } from './directory-filters'
import { durationQueryParams } from './duration-filter'
import { loggedUnit } from './logged-time'
import { periods, reviewStates, type TimeQuery } from './time-management'
import { clientList } from './client-data'
import { askedClient, projectNames, projects, tasks, taskSorts } from './data'
import { memberProfilePath, memberProfiles } from './member-profiles'
import { workspaceViewPath } from './navigation'
import type { requireWorkspace } from './session'
import { workspaceAvatarPhotos } from './workspace-avatar-photos'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
export type TaskWorkspace = Awaited<ReturnType<typeof loadTaskWorkspace>>

/** The post that a new task starts from. */
async function sourcePost({db,workspace}:Context,id:string) {
  const {data,error} = await db.from('signals').select('id,project_id,content,sentiment,alert_type,sources(time_account_id,listening_purpose)')
    .eq('workspace_id',workspace.id).eq('id',id).maybeSingle()
  if (error) throw new Error('The post of the new task is unavailable.')
  return data
}

/** The people, places and progress around the task list. `listing` is still loading, so the page can draw everything else first. */
export async function loadTaskWorkspace(ctx:Context, query:TimeQuery) {
  const personalOnly = isPersonalTaskRole(ctx.role)
  const mine = query.mine==='1' || personalOnly
  const board = query.layout==='board'
  const person = mine ? undefined : z.uuid().safeParse(query.person).data
  const canCreate = ctx.sectionLevels.tasks!=='view' && taskOperators.includes(ctx.role)
  const companyScope = ['owner','admin','md','viewer'].includes(ctx.role)
  const hasProjects = ctx.features.includes('projects')
  const hasAccounts = ctx.features.includes('accounts')
  const wid = ctx.workspace.id
  const selectedValue = z.uuid().safeParse(query.task)
  if (query.task!==undefined && !selectedValue.success) notFound()
  const selected = selectedValue.data
  const viewDepartment = mine ? undefined : z.string().regex(/^[A-Z0-9]{2,12}$/).safeParse(query.department).data
  const sourceId = canCreate && ctx.listening ? z.uuid().safeParse(query.signal).data : undefined
  const {q} = directoryFilters(query)
  const client = askedClient(query)
  const open = query.state==='open'
  const chosen = (value:unknown,choices:object) => typeof value==='string' && Object.hasOwn(choices,value) && value!=='all' ? value : ''
  const timeFilters = {taskPeriod:chosen(query.taskPeriod,periods),taskReview:chosen(query.taskReview,reviewStates),
    ...(query.duration==='any' ? {} : durationQueryParams(query))}
  const display = loggedUnit(query.display)
  const list = tableState(workspaceViewPath(wid,'tasks'),query,{sorts:taskSorts,sort:'due_on',
    filters:{q,department:viewDepartment ?? '',client,state:open ? 'open' : '',...timeFilters},
    keep:{...(board ? {layout:'board'} : {}),...(mine && !personalOnly ? {mine:'1'} : {}),...(person ? {person} : {}),...(display==='auto' ? {} : {display})}})
  const table = {...list,size:board ? 60 : list.size}
  const requested = tasks(ctx,table,{mine,department:viewDepartment,person,client,open,selected,term:q,time:query})
  // Photos and profiles need the ids of another answer. They follow that answer directly instead of waiting for all of them.
  const rosterRead = Promise.resolve(ctx.db.rpc('workspace_people',{wid}))
  const progressRead = Promise.resolve(selected ? {data:[],error:null} : ctx.db.rpc('task_progress_details',{wid,department:viewDepartment??null,only_mine:mine}))
    .then(({data,error})=>({error,rows:(data ?? []).filter(row=>!person || row.assignee===person)}))
  const [projectRows, clients, roster, departments, source, {rows:progressRows,error:progressError}, workers, photos, profiles, managed] = await Promise.all([
    hasProjects ? projects(ctx) : [],
    hasAccounts ? ctx.db.from('time_accounts').select('id,name,archived_at').eq('workspace_id',wid).order('name').order('id') : null,
    rosterRead,
    companyScope ? ctx.db.from('workspace_departments').select('code,name').eq('workspace_id',wid).order('name') : null,
    sourceId ? sourcePost(ctx,sourceId) : null,
    progressRead,
    canCreate ? ctx.db.rpc('task_assignees',{wid}) : null,
    rosterRead.then(({data})=>workspaceAvatarPhotos(ctx,(data ?? []).map(member=>member.member_id))),
    progressRead.then(({rows})=>memberProfiles(ctx,mine ? [] : rows.flatMap(row=>row.assignee ? [row.assignee] : []))),
    sourceId && hasAccounts ? clientList(ctx) : null,
  ])
  if (roster.error || departments?.error) throw new Error('Task assignments are unavailable.')
  const members = roster.data
  const canAssign = (member: typeof members[number]) =>
    canAssignTaskTo(ctx.role,ctx.department,member.member_role as Role,member.department_code,member.member_id===ctx.user)
  // The database decides who can receive work. Before its update, only the role rule applies.
  const receives = workers?.data && new Set(workers.data)
  const assignable = members.filter(member=>canAssign(member) && (!receives || receives.has(member.member_id)))
  const listing = requested.then(async page=>{
    const fromPosts = page.rows.flatMap(task=>task.signal_id ? [task.id] : [])
    const [projectName,faces,links] = await Promise.all([projectNames(ctx,page.rows.map(task=>task.project_id),projectRows),
      workspaceAvatarPhotos(ctx,page.rows.flatMap(task=>task.assignee && !photos.has(task.assignee) ? [task.assignee] : [])),
      fromPosts.length ? ctx.db.rpc('task_links',{wid,ids:fromPosts}) : null])
    if (links?.error) console.warn('Links to posts unavailable',{code:links.error.code})
    return {...page,projectName,links:links?.data ?? {},photos:new Map([...photos,...faces])}
  })
  const signalPath = workspaceViewPath(wid,'signals')
  const clientRows = clients?.data ?? []
  if (clients?.error) console.warn('Task clients unavailable',{code:clients.error.code})
  const clientName = new Map(clientRows.map(client=>[client.id,client.name]))
  const membersById = new Map(members.map(member=>[member.member_id,member]))
  const memberLabel = (id: string | null) => {
    if (!id) return 'Unassigned'
    if (id===ctx.user) return 'Me'
    const member = membersById.get(id)
    return member?.display_name || member?.email || 'Workspace member'
  }
  const assignmentOptions = assignable.map(member=>({
    id:member.member_id,name:memberLabel(member.member_id),photoUrl:photos.get(member.member_id),
    detail:member.department_code || ctx.roleNames[member.member_role as Role],searchText:member.display_name || member.email || undefined,
  }))
  const manager = managed?.data?.clients.find(({id})=>id===source?.sources?.time_account_id)?.manager?.id
  // Another view of the list keeps the filters, size and order, and starts at page 1.
  const view = (change:Record<string,string>) => {
    const params = new URLSearchParams(Object.entries({...table.params,...change}).filter(([,value])=>value))
    return table.path+(params.size ? '?'+params : '')
  }
  const departmentNames = new Map(departments?.data?.map(row=>[row.code,row.name]))
  const progressViewRows = progressRows.map(row=>{
    const id = row.assignee
    const member = id ? membersById.get(id) : undefined
    const profile = id ? profiles.get(id) : undefined
    return {
      ...row, statuses:z.record(z.string(),z.number().int().nonnegative()).safeParse(row.statuses).data ?? {},
      titles:z.record(z.string(),z.array(z.string()).max(4)).safeParse(row.titles).data ?? {},
      name:memberLabel(id), photoUrl:id ? photos.get(id) : undefined,
      detail:member && [profile?.member_role==='super_admin' ? 'Super Admin' : profile?.custom_role_name ?? ctx.roleNames[member.member_role as Role],
        profile?.department_name ?? departmentNames.get(member.department_code ?? '') ?? member.department_code]
        .filter(Boolean).join(' · '),
      profile:id && id!==ctx.user && profile ? memberProfilePath(wid,id,'tasks') : undefined,
      tasks:id && row.active+row.in_review+row.finished > 0 ? view({mine:'',person:id})+'#task-list' : undefined,
    }
  })
  return {
    table, listing, q, client, open, clientFilter:clientRows.map(({id,name,archived_at})=>({id,name,ended:archived_at!==null})), board, display, timeQuery:query, timeFiltered:Object.values(timeFilters).some(Boolean), selected, wid, signalPath, source, sourceId, manager,
    hasProjects, hasAccounts, projectRows, personalOnly, companyScope, mine, person, clientOptions:clientRows.filter(client=>client.archived_at===null), clientName,
    viewDepartment, departments:departments?.data ?? [], canCreate, membersById, memberLabel, photos, assignmentOptions, canAssign, view,
    progressViewRows, progressError,
  }
}
