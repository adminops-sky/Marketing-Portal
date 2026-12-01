'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { authenticated } from '@/lib/supabase'
import { platformNavigationRole } from '@/modules/workspace/session'

export async function approveAccount(member: string) {
  if (!z.uuid().safeParse(member).success) return 'This approval request is unavailable.'
  if (!await platformNavigationRole()) return 'You need platform administration access to approve accounts.'
  const { db } = await authenticated()
  const { error } = await db.rpc('approve_account', { member })
  if (error?.code === 'PT409') return 'This account must confirm its email before approval.'
  if (error?.code === '42501') return 'This account is outside your approval access. Refresh the approval list to continue.'
  if (error) {
    console.error('Account approval failed', { code: error.code })
    return 'The account could not be approved. Try again.'
  }
  revalidatePath('/platform')
  return ''
}
