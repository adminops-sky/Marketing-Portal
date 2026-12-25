import type { AssigneeOption } from './assignee-picker'
import type { Role } from './contracts'
import type { requireWorkspace } from './session'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

export async function staffManagerOptions(ctx:Context,departments:Map<string,string>|PromiseLike<Map<string,string>>) {
  if (ctx.sectionLevels[ctx.role==='md'?'team':'staff']!=='full') return []
  const wid=ctx.workspace.id
  const choices=await ctx.db.rpc('staff_manager_choices',{wid})
  const directory=choices.error ? await ctx.db.rpc('staff_directory',{wid})
    .select('member_id,display_name,email,member_role,department_code') : null
  if (directory?.error) {
    console.warn('Reporting managers could not be loaded',{choices:choices.error?.code,directory:directory.error.code})
    return null
  }
  const managers=choices.data ?? directory?.data?.filter(person=>['owner','admin','md','head','manager','lead','super_admin'].includes(person.member_role)) ?? []
  const departmentNames=await departments
  return managers.map(manager=>({
    id:manager.member_id,department:manager.department_code,name:manager.display_name || ('email' in manager && typeof manager.email==='string' ? manager.email : '') || 'Workspace member',role:manager.member_role,
    detail:[manager.member_role==='super_admin' ? 'Super Admin' : ctx.roleNames[manager.member_role as Role],manager.department_code && departmentNames.get(manager.department_code)].filter(Boolean).join(' · '),
  })) satisfies (AssigneeOption & {role:string})[]
}
