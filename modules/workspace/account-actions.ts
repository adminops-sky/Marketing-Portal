'use server'

import { revalidatePath } from 'next/cache'
import { notFound, redirect } from 'next/navigation'
import { z } from 'zod'
import { notices } from '@/components/fields'
import { workspaceViewPath } from './navigation'
import { requireWorkspaceFeature } from './session'
import { accountGroupCode, accountGroupName, canManageAccounts, isMissingAccountGroupRpc } from './time-management'

const errors: Record<string, string> = {
  PT429: 'rate', '23505': 'duplicate', '23514': 'invalid', '23503': 'reference', '42501': 'permission', P0002: 'reference',
}

/** Assigns one person to a client or removes them. `back` is the query of the page the button is on. */
export async function assignClient(wid: string, client: string, back: string, form: FormData) {
  const { db, role } = await requireWorkspaceFeature(wid,'accounts','editor')
  if (!canManageAccounts(role)) notFound()
  const query = new URLSearchParams(back)
  const data = z.object({ account: z.uuid(), member: z.uuid(), assigned: z.enum(['yes', 'no']) }).safeParse({ account: client, ...Object.fromEntries(form) })
  const error = data.success ? (await db.rpc('set_time_account_assignment', {
    wid, account: data.data.account, member: data.data.member, is_assigned: data.data.assigned === 'yes',
  })).error : { code: '23514' }
  if (!error) revalidatePath('/w/'+wid,'layout')
  // Somebody made this person the account manager after the page was opened.
  query.set('notice', !error ? 'saved' : data.success && error.code === '23514' ? 'clientManager' : errors[error.code] ?? 'server')
  // A saved change returns to its row, where it shows. A refused one starts at the top, where the message is.
  redirect(workspaceViewPath(wid, 'accounts') + '?' + query + (error || !data.success ? '' : '#person-' + data.data.member))
}

/** A refusal returns its reason, so the form keeps what was typed. */
export async function saveAccountGroup(wid: string, _: string, form: FormData): Promise<string> {
  const { db, role } = await requireWorkspaceFeature(wid, 'accounts', 'full')
  if (role !== 'owner') notFound()
  const name = accountGroupName.safeParse(form.get('name'))
  const code = accountGroupCode.nullable().safeParse(form.get('group'))
  if (!name.success || !code.success) return 'Enter a group name of up to 100 characters.'

  const { error } = await db.rpc('save_time_account_group', { wid, group_code: code.data, group_name: name.data })
  if (error) return notices[isMissingAccountGroupRpc(error.code) ? 'migration' : errors[error.code] ?? 'server']
  revalidatePath('/w/'+wid,'layout')
  redirect(workspaceViewPath(wid, 'accounts') + '?manageGroups=1&notice=saved')
}

export async function deleteDirectoryRecord(wid: string, kind: 'client' | 'group', target: string, _previous: string, form: FormData) {
  const { db, role } = await requireWorkspaceFeature(wid,'accounts','full')
  if (!canManageAccounts(role) || (kind === 'group' && role !== 'owner')) notFound()
  const id = (kind === 'group' ? accountGroupCode : z.uuid()).safeParse(target)
  const name = z.string().min(1).max(100).safeParse(form.get('confirmation'))
  if (!id.success || !name.success) return 'Refresh the directory and check the name before deleting.'
  const { error } = kind === 'group'
    ? await db.rpc('delete_time_account_group',{wid,group_code:id.data,confirmation:name.data})
    : await db.rpc('delete_time_account',{wid,account:id.data,confirmation:name.data})
  if (error) {
    if (error.code === '23503') return kind === 'group'
      ? 'Move the clients in this group to another group before deleting it.'
      : 'Tasks, projects, files, time, sources or reports still use this client. Set its status to Ended to keep that history.'
    if (error.code === '23514' || error.code === 'P0002') return 'This '+kind+' changed. Refresh the directory and review it before deleting.'
    if (error.code === 'PT429') return 'Too many requests. Wait a minute, then try again.'
    if (isMissingAccountGroupRpc(error.code)) return 'Apply the latest database migration before deleting this '+kind+'.'
    return 'The '+kind+' could not be deleted. Try again.'
  }
  revalidatePath('/w/'+wid,'layout')
  const query = kind === 'group' ? '?manageGroups=1&notice=accountGroupDeleted#account-groups' : '?notice=clientDeleted#account-directory'
  redirect(workspaceViewPath(wid, 'accounts') + query)
}
