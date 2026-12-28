'use server'

import { revalidatePath } from 'next/cache'
import { requireWorkspace } from './session'

export async function setWorkspacePresence(wid:string, on:boolean) {
  const { db, role } = await requireWorkspace(wid)
  if (role!=='owner') return 'Only a workspace owner can turn presence on or off.'
  const { error } = await db.rpc('set_workspace_presence',{wid,turned_on:on===true})
  if (error) return error.code==='42501' ? 'Your account no longer has permission to change this.' : 'Presence was not changed. Try again.'
  revalidatePath('/w/'+wid,'layout')
  return ''
}
