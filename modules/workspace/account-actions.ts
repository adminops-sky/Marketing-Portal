'use server'

import { revalidatePath } from 'next/cache'
import { notFound, redirect } from 'next/navigation'
import { z } from 'zod'
import { pageNumber, pageSize, sizeParam } from '@/lib/page-size'
import { workspaceViewPath } from './navigation'
import { requireWorkspaceFeature } from './session'
import { accountGroupCode, accountGroupName, canManageAccounts, isMissingAccountGroupRpc } from './time-management'

const errors: Record<string, string> = {
  PT429: 'rate', '23505': 'duplicate', '23514': 'invalid', '23503': 'reference', '42501': 'permission', P0002: 'reference',
}

export async function accountAction(wid: string, command: 'save' | 'assign', account: string | null, form: FormData) {
  const { db, role } = await requireWorkspaceFeature(wid,'accounts','editor')
  if (!canManageAccounts(role)) notFound()
  if (account !== null && !z.uuid().safeParse(account).success) notFound()
  const destination = workspaceViewPath(wid, 'accounts')
  const input = Object.fromEntries(form)
  let result
  if (command === 'save') {
    const data = z.object({
      name: z.string().trim().min(1).max(100),
      group: accountGroupCode,
      archive: z.enum(['yes', 'no']).default('no'),
    }).safeParse(input)
    if (!data.success) redirect(destination + '?notice=invalid')
    result = await db.rpc('save_time_account', {
      wid, account, account_name: data.data.name, group_code: data.data.group, is_archived: data.data.archive === 'yes',
    })
  } else if (command === 'assign' && account) {
    const data = z.object({ member: z.uuid(), assigned: z.enum(['yes', 'no']) }).safeParse(input)
    if (!data.success) redirect(destination + '?notice=invalid')
    result = await db.rpc('set_time_account_assignment', {
      wid, account, member: data.data.member, is_assigned: data.data.assigned === 'yes',
    })
  } else {
    notFound()
  }
  const query = new URLSearchParams({ notice: result.error ? errors[result.error.code] ?? 'server' : 'saved' })
  if (command === 'assign' && account) {
    query.set('account',account)
    if (typeof input.q==='string' && input.q) query.set('q',input.q.slice(0,100))
    if (input.status==='active' || input.status==='archived') query.set('status',input.status)
    for (const [key,value] of Object.entries(sizeParam(pageSize(input.size)))) query.set(key,value)
    if (typeof input.sort==='string' && input.sort) query.set('sort',input.sort.slice(0,20))
    if (pageNumber(input.page)>1) query.set('page',String(pageNumber(input.page)))
  }
  if (!result.error) revalidatePath('/w/'+wid,'layout')
  redirect(destination + '?' + query)
}

export async function saveAccountGroup(wid: string, form: FormData) {
  const { db, role } = await requireWorkspaceFeature(wid, 'accounts', 'full')
  if (role !== 'owner') notFound()
  const destination = workspaceViewPath(wid, 'accounts') + '?manageGroups=1&notice='
  const name = accountGroupName.safeParse(form.get('name'))
  const code = accountGroupCode.nullable().safeParse(form.get('group'))
  if (!name.success || !code.success) redirect(destination + 'invalid')

  const { error } = await db.rpc('save_time_account_group', { wid, group_code: code.data, group_name: name.data })
  if (!error) revalidatePath('/w/'+wid,'layout')
  const notice = error ? (isMissingAccountGroupRpc(error.code) ? 'migration' : errors[error.code] ?? 'server') : 'saved'
  redirect(destination + notice)
}

export async function deleteDirectoryRecord(wid: string, kind: 'account' | 'group', target: string, _previous: string, form: FormData) {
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
      ? 'Move the accounts in this group to another group before deleting it.'
      : 'Tasks, time entries, sources, or reporting history still use this account. Archive it to keep that history.'
    if (error.code === '23514' || error.code === 'P0002') return 'This '+kind+' changed. Refresh the directory and review it before deleting.'
    if (error.code === 'PT429') return 'Too many requests. Wait a minute, then try again.'
    if (isMissingAccountGroupRpc(error.code)) return 'Apply the latest database migration before deleting this '+kind+'.'
    return 'The '+kind+' could not be deleted. Try again.'
  }
  revalidatePath('/w/'+wid,'layout')
  const query = kind === 'group' ? '?manageGroups=1&notice=accountGroupDeleted#account-groups' : '?notice=clientAccountDeleted#account-directory'
  redirect(workspaceViewPath(wid, 'accounts') + query)
}
