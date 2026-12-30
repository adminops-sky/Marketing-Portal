'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { authenticated } from '@/lib/supabase'
import { platformNavigationRole } from '@/modules/workspace/session'

export async function approveAccount(member: string, _previous: string, form: FormData) {
  if (!z.uuid().safeParse(member).success) return 'This approval request is unavailable.'
  const workspace = z.uuid().safeParse(form.get('workspace'))
  if (!workspace.success) return 'Choose the workspace you are approving.'
  if (!await platformNavigationRole()) return 'You need platform administration access to approve accounts.'
  const { db } = await authenticated()
  const { error } = await db.rpc('approve_workspace_account', { wid:workspace.data, member })
  if (error?.code === 'PT409') return 'This account must confirm its email before approval.'
  if (error?.code === '42501') return 'This account is outside your approval access. Refresh the approval list to continue.'
  if (error) {
    console.error('Account approval failed', { code: error.code })
    return 'The account could not be approved. Try again.'
  }
  revalidatePath('/platform')
  return ''
}

/** Declining deletes the sign-in, so nothing of the request stays. The database refuses a request that was decided in the meantime. */
export async function declineAccount(member: string, _previous: string, form: FormData) {
  if (!z.uuid().safeParse(member).success) return 'This approval request is unavailable.'
  const { db } = await authenticated()
  const { error } = await db.rpc('decline_account_request', { member, confirmation:String(form.get('confirmation') ?? '') })
  if (error?.code === '42501' || error?.code === '23514') return 'This request has changed or is already gone. Refresh the list.'
  if (error?.code === 'PT429') return 'Too many account changes. Try again in a minute.'
  if (error) {
    console.error('Account request could not be declined', { code: error.code })
    return 'The request could not be declined. Try again.'
  }
  revalidatePath('/platform')
  return ''
}
