'use server'

import { redirect } from 'next/navigation'
import { checkAuthForm, type AuthState } from '@/lib/auth-forms'
import { afterAuthPath, authContinuation, authPagePath, inviteCode, invitePath } from '@/lib/invite-continuation'
import { currentPortalSession, database } from '@/lib/supabase'
import { staffEmailCredentials, staffEmailSession, staffInvitationNoticePath, staffInvitationPath } from '@/modules/workspace/staff-invitation'
import { staffInvitationAuth, staffInvitationAvailability, verifiedInvitation } from '@/modules/workspace/staff-email'
import { staffPasswordSetup } from './setup'

export async function verifyStaffInvitation(form: FormData) {
  const input = Object.fromEntries(form)
  const credentials = staffEmailCredentials(input) ?? staffEmailSession(input)
  if (!credentials) redirect(staffInvitationNoticePath(inviteCode(input.invite), 'incomplete'))

  const { invite, type } = credentials
  const availability = await staffInvitationAvailability(invite)
  if (availability !== 'active') redirect(staffInvitationNoticePath(invite, availability))
  const current = await currentPortalSession()
  if (current) {
    const eligibility = await verifiedInvitation(current.db, invite)
    if (eligibility.error) redirect(staffInvitationNoticePath(invite, 'unavailable'))
    if (!eligibility.detail) redirect(staffInvitationNoticePath(invite, 'recipient'))
    redirect(eligibility.detail.needsPassword || current.approval === 'password-required'
      ? authPagePath(staffInvitationPath, authContinuation(invite, undefined))
      : invitePath('/join', invite))
  }
  const verification = staffInvitationAuth()
  if (!verification) redirect(staffInvitationNoticePath(invite, 'unavailable'))

  // Check the invitation against the verified recipient before replacing the browser session.
  const result = await ('token_hash' in credentials
    ? verification.auth.verifyOtp({ token_hash: credentials.token_hash, type: credentials.type })
    : verification.auth.refreshSession({ refresh_token: credentials.refresh_token })).catch(() => null)
  if (!result || result.error?.status === 0 || (result.error?.status ?? 0) >= 500) {
    redirect(staffInvitationNoticePath(invite, 'unavailable'))
  }
  if (result.error?.status === 429) redirect(staffInvitationNoticePath(invite, 'rate'))
  if (result.error || !result.data.session) redirect(staffInvitationNoticePath(invite, 'verification'))

  const eligibility=await verifiedInvitation(verification,invite)
  if (eligibility.error) redirect(staffInvitationNoticePath(invite,'unavailable'))
  if (!eligibility.detail) redirect(staffInvitationNoticePath(invite,'recipient'))

  const db = await database()
  const { error } = await db.auth.setSession(result.data.session)
  if (error) redirect(staffInvitationNoticePath(invite, 'unavailable'))
  if (eligibility.detail.needsPassword ?? type==='invite') redirect(staffInvitationPath+'?password=1&invite='+invite)
  redirect(invitePath('/join',invite))
}

export async function setStaffPassword(_state: AuthState, form: FormData): Promise<AuthState> {
  const continuation = authContinuation(form.get('invite'), form.get('authorization_id'))
  const { db } = await staffPasswordSetup(continuation)
  const { data, state } = checkAuthForm('newPassword', form)
  if (state) return state
  const { error } = await db.auth.updateUser({ password: data.password })
  if (error) {
    console.error('Invited password was not saved', { code: error.code, status: error.status })
    return error.code === 'weak_password'
      ? { fields: { password: 'Choose a stronger password. Try a longer phrase or a password manager.' } }
      : { message: 'We couldn’t save your password. Try again, or sign out and choose Forgot password.' }
  }
  redirect(afterAuthPath(continuation))
}
