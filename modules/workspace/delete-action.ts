'use server'

import { revalidatePath } from 'next/cache'
import { notFound, redirect, RedirectType } from 'next/navigation'
import { requireWorkspaceDeletion } from './session'

export async function deleteWorkspace(wid: string, _: string, form: FormData) {
  const { db, workspace } = await requireWorkspaceDeletion(wid)
  const confirmation = form.get('confirmation')
  const mismatch = 'Enter the workspace name exactly as shown.'
  if (confirmation !== workspace.name) return mismatch
  const { error } = await db.rpc('delete_workspace', { wid, confirmation })
  if (error?.code === '42501') notFound()
  if (error?.code === '23514') return mismatch
  if (error) {
    console.error('Workspace deletion failed', { code: error.code })
    return 'The workspace could not be deleted. Please try again.'
  }
  revalidatePath('/', 'layout')
  redirect('/', RedirectType.replace)
}
