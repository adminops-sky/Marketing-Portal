'use server'

import { redirect } from 'next/navigation'
import { z } from 'zod'
import { requireWorkspace } from './session'

export async function updateDepartment(wid: string, form: FormData) {
  const { db, role, features, sectionLevels } = await requireWorkspace(wid)
  const path = '/w/'+wid+'/team?notice='
  if (sectionLevels[role==='md'?'team':'staff']!=='full') redirect(path+'permission')
  if (role === 'md' ? !features.includes('team') : !['owner','admin'].includes(role) || !features.includes('staff')) {
    redirect(path+'permission')
  }
  const input = z.object({ member:z.uuid(), department:z.union([z.string().regex(/^[A-Z][A-Z0-9]{1,7}$/),z.literal('')]) }).safeParse(Object.fromEntries(form))
  if (!input.success) redirect(path+'invalid')
  const {error} = await db.rpc('set_member_department',{wid,member:input.data.member,department:input.data.department||null})
  if (error?.code==='42501') redirect(path+'permission')
  if (error?.code==='23505') redirect(path+'duplicate')
  if (error?.code==='PT429') redirect(path+'rate')
  if (error) redirect(path+'server')
  redirect(path+'saved')
}

export async function createDepartment(wid: string, form: FormData) {
  const { db, role, features, sectionLevels } = await requireWorkspace(wid)
  const path = '/w/'+wid+'/team?notice='
  if (sectionLevels[role==='md'?'team':'staff']!=='full' || role!=='md' || !features.includes('team')) redirect(path+'permission')
  const input = z.object({
    code:z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9]{1,7}$/),
    name:z.string().trim().min(1).max(60),
  }).safeParse(Object.fromEntries(form))
  if (!input.success) redirect(path+'invalid')
  const { error } = await db.from('workspace_departments').insert({workspace_id:wid,...input.data})
  redirect(path+(error ? error.code==='23505' ? 'duplicate' : 'server' : 'saved'))
}
