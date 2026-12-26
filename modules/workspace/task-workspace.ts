import { notFound } from 'next/navigation'
import 'server-only'
import { z } from 'zod'
import { canAssignTaskTo, isPersonalTaskRole, taskOperators, type Role } from './contracts'
import { durationQueryParams } from './duration-filter'
import { loggedUnit } from './logged-time'
import type { TimeQuery } from './time-management'
import { projectNames, projects, signalForTask, tasks } from './data'
import { memberProfilePath, memberProfiles } from './member-profiles'
import { workspaceViewPath } from './navigation'
import type { requireWorkspace } from './session'
import { workspaceAvatarPhotos } from './workspace-avatar-photos'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
export type TaskFilters = { selected?:unknown;
  mine:boolean; layout:'board'|'list'; signal?:unknown; department?:unknown; page?:unknown; person?:unknown; timeQuery?:TimeQuery
}

export async function loadTaskWorkspace(ctx:Context, { mine:requestedMine, layout, signal, department, person:rawPerson,selected:rawSelected, page:rawPage,timeQuery={} }:TaskFilters) {
  const personalOnly = isPersonalTaskRole(ctx.role)
  const mine = requestedMine || personalOnly
  const person = mine ? undefined : z.uuid().safeParse(rawPerson).data
  const canCreate = ctx.sectionLevels.tasks!=='view' && taskOperators.includes(ctx.role)
  const companyScope = ['owner','admin','md','viewer'].includes(ctx.role)
  const hasProjects = ctx.features.includes('projects')
  const hasAccounts = ctx.features.includes('accounts')
  const wid = ctx.workspace.id
  const selectedValue = z.uuid().safeParse(rawSelected)
  if (rawSelected!==undefined && !selectedValue.success) notFound()
  const selected = selectedValue.data
  const viewDepartment = mine ? undefined : z.string().regex(/^[A-Z0-9]{2,12}$/).safeParse(department).data
  const sourceId = canCreate && ctx.listening ? z.uuid().safeParse(signal).data : undefined
  const requestedPage = typeof rawPage==='string' && /^\d{1,5}$/.test(rawPage) ? Math.max(1, Number(rawPage)) : 1
  const size = layout==='board' ? 60 : 25
  const [taskPage, projectRows, clients, roster, departments, source, progress, workers] = await Promise.all([
    tasks(ctx,mine,viewDepartment,requestedPage,size,person,selected,timeQuery),
    hasProjects ? projects(ctx) : [],
    hasAccounts ? ctx.db.from('time_accounts').select('id,name,archived_at').eq('workspace_id',wid).order('name').order('id') : null,
    ctx.db.rpc('workspace_people',{wid}),
    companyScope ? ctx.db.from('workspace_departments').select('code,name').eq('workspace_id',wid).order('name') : null,
    sourceId ? signalForTask(ctx,sourceId) : null,
    selected ? {data:[],error:null} : ctx.db.rpc('task_progress_details',{wid,department:viewDepartment??null,only_mine:mine}),
    canCreate ? ctx.db.rpc('task_assignees',{wid}) : null,
  ])
  const { rows:items, page } = taskPage
  if (roster.error || departments?.error) throw new Error('Task assignments are unavailable.')
  const members = roster.data
  const canAssign = (member: typeof members[number]) =>
    canAssignTaskTo(ctx.role,ctx.department,member.member_role as Role,member.department_code,member.member_id===ctx.user)
  // The database decides who can receive work. Before its update, only the role rule applies.
  const receives = workers?.data && new Set(workers.data)
  const assignable = members.filter(member=>canAssign(member) && (!receives || receives.has(member.member_id)))
  const progressRows = (progress.data ?? []).filter(row=>!person || row.assignee===person)
  const progressIds = mine ? [] : progressRows.flatMap(row=>row.assignee ? [row.assignee] : [])
  const [projectName,photos, profiles] = await Promise.all([projectNames(ctx,items.map(item=>item.project_id),projectRows),workspaceAvatarPhotos(ctx,[
    ...assignable.map(member=>member.member_id),
    ...items.flatMap(task=>task.assignee ? [task.assignee] : []),
    ...progressIds,
  ]), memberProfiles(ctx,progressIds)])
  const path = workspaceViewPath(wid,'tasks')
  const signalPath = workspaceViewPath(wid,'signals')
  const clientRows = clients?.data ?? []
  if (clients?.error) console.warn('Task client accounts unavailable',{code:clients.error.code})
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
  const view = (board:boolean, own:boolean, next=1, member?:string) => path + '?' + new URLSearchParams({
    ...durationQueryParams(timeQuery),
    ...Object.fromEntries(['display','taskPeriod','taskReview'].flatMap(key=>typeof timeQuery[key]==='string' ? [[key,timeQuery[key]]] : [])),
    layout:board?'board':'list', ...(own?{mine:'1'}:{}), ...(!own && viewDepartment?{department:viewDepartment}:{}),
    ...(!own && member?{person:member}:{}), ...(next>1 ? {page:String(next)} : {}),
  })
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
      tasks:id && row.active+row.in_review+row.finished > 0 ? view(layout==='board',false,1,id)+'#task-list' : undefined,
    }
  })
  return {
    display:loggedUnit(timeQuery.display), timeQuery, selected,wid,path,signalPath, source, sourceId, hasProjects, hasAccounts:hasAccounts && taskPage.clientTasksReady, projectRows, personalOnly, companyScope, mine, person,
    clientOptions:taskPage.clientTasksReady ? clientRows.filter(client=>client.archived_at===null) : [], clientName,
    viewDepartment, departments:departments?.data ?? [], canCreate, page, size, items, taskPage, projectName,
    membersById, memberLabel, photos, assignmentOptions, canAssign, view, progressViewRows, progressError:progress.error,
  }
}
