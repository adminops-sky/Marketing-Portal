'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { workspaceViewPath } from './navigation'
import { requireWorkspace } from './session'

const departmentFields = z.object({
  code:z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9]{1,7}$/),
  name:z.string().trim().min(1).max(60),
})

function departmentUpdatePath(wid:string, rosterQuery:string, notice:string) {
  const query = new URLSearchParams(rosterQuery)
  query.set('notice',notice)
  return workspaceViewPath(wid,'departments')+'?'+query
}

export async function saveOwnerDepartment(wid: string, creating: boolean, rosterQuery:string, _:string, form: FormData):Promise<string> {
  const { db, role, sectionLevels } = await requireWorkspace(wid)
  if ((role!=='owner' && role!=='admin') || sectionLevels.staff!=='full') return 'Changing departments requires full Staff access.'
  const input = departmentFields.safeParse(Object.fromEntries(form))
  if (!input.success) return 'Enter a name and a code of 2–8 letters or numbers that starts with a letter.'
  const {error} = await db.rpc('save_workspace_department',{
    wid,department_code:input.data.code,department_name:input.data.name,creating,
  })
  if (error) {
    const notices:Record<string,string> = {
      '23505':'A department already uses that name or code.',
      '42501':'Your account no longer has permission to manage departments.',
      PT429:'Too many changes. Wait a minute and try again.',
      P0002:'This department is no longer available. Close this form and refresh the list.',
      PGRST202:'This feature needs a database update. Contact your administrator.',
    }
    return notices[error.code] ?? 'The department could not be saved. Try again.'
  }
  revalidatePath('/w/'+wid,'layout')
  redirect(departmentUpdatePath(wid,rosterQuery,creating?'departmentAdded':'departmentUpdated'))
}

export async function deleteDepartment(wid: string, code: string, rosterQuery:string, _: string, form: FormData) {
  const { db, role, sectionLevels } = await requireWorkspace(wid)
  if ((role!=='owner' && role!=='admin') || sectionLevels.staff!=='full') return 'Changing departments requires full Staff access.'
  const confirmation = form.get('confirmation')
  if (typeof confirmation !== 'string' || !/^[A-Z][A-Z0-9]{1,7}$/.test(code)) return 'Choose a department to delete.'
  const { error } = await db.rpc('delete_workspace_department', { wid, department_code: code, confirmation })
  if (error?.code === '42501') return 'Your account no longer has permission to manage departments.'
  if (error?.code === '23503') return 'Reassign members and wait for pending invitations to expire before deleting this department.'
  if (error?.code === '23514') return 'The department name changed. Reload the page and try again.'
  if (error?.code === 'PT409') return 'This department opens sections for its people, so it cannot be deleted. You can rename it.'
  if (error?.code === 'PT429') return 'Too many changes. Try again in a minute.'
  if (error?.code === 'PGRST202') return 'Update the database to delete departments.'
  if (error) return 'The department could not be deleted. Reload the page and try again.'
  revalidatePath('/w/'+wid,'layout')
  const query = new URLSearchParams(rosterQuery)
  if (query.get('department')===code) query.delete('department')
  redirect(departmentUpdatePath(wid,query.toString(),'departmentDeleted'))
}

const staffFields = z.object({
  name:z.string().trim().min(1).max(80),
  title:z.string().trim().max(100),
  supervisor:z.preprocess(value=>value || null,z.uuid().nullable()),
  hours:z.union([z.literal(''),z.string().regex(/^\d{1,3}(?:\.\d)?$/)
    .transform(Number).pipe(z.number().min(0).max(744))]),
})

export async function saveOwnerStaffDetails(wid:string,member:string,returnQuery:string,form:FormData) {
  const {db,role} = await requireWorkspace(wid)
  const path = workspaceViewPath(wid,'staff')
  const query = new URLSearchParams(returnQuery)
  const finish = (notice:string, editing=true):never => {
    if (editing && z.uuid().safeParse(member).success) query.set('details',member)
    query.set('notice',notice)
    redirect(path+'?'+query)
  }
  if (role!=='owner') return finish('permission',false)
  if (!z.uuid().safeParse(member).success) return finish('invalid',false)
  const input = staffFields.safeParse(Object.fromEntries(form))
  if (!input.success) return finish('invalid')
  const {error} = await db.rpc('save_owner_staff_details',{
    wid,member,member_name:input.data.name,title:input.data.title,supervisor:input.data.supervisor,
    hours_per_month:input.data.hours === '' ? null : input.data.hours,
  })
  if (error) {
    const notices:Record<string,string> = {
      '42501':'permission','23503':'staffSupervisor','23514':'invalid','PT409':'staffCycle',
      'PT429':'rate','P0002':'reference','PGRST202':'migration',
    }
    return finish(notices[error.code] ?? 'server')
  }
  revalidatePath('/w/'+wid,'layout')
  finish('saved',false)
}

export async function saveStaffSupervisor(wid:string, member:string, previous:string|null, _:string, form:FormData) {
  const {db,role,sectionLevels} = await requireWorkspace(wid)
  if ((role!=='owner' && role!=='admin') || sectionLevels.staff!=='full') return 'Reporting changes require full Staff access.'
  const input = staffFields.shape.supervisor.safeParse(form.get('supervisor'))
  if (!input.success || !z.uuid().safeParse(member).success) return 'Choose a workspace member.'
  const {error} = await db.rpc('set_staff_supervisor',{wid,member,supervisor:input.data,previous})
  if (error?.code === '23514') return 'A managing director can report to an owner or admin.'
  if (error?.code === 'PT409') return 'The reporting line changed or would create a cycle. Refresh and choose again.'
  if (error?.code === '23503') return 'This person cannot be their manager. Choose somebody with a higher role in the same department, or an Owner, Admin or Managing director.'
  if (error?.code === 'PT429') return 'Too many changes. Wait a minute and try again.'
  if (error) return 'The reporting line could not be saved. Refresh and try again.'
  revalidatePath('/w/'+wid,'layout')
  return 'Saved'
}
