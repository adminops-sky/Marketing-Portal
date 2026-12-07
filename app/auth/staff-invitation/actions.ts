'use server'

import { redirect } from 'next/navigation'
import { z } from 'zod'
import { inviteCode, invitePath } from '@/lib/invite-continuation'
import { canonicalAppOrigin } from '@/lib/config'
import { passwordBudget } from '@/lib/password-budget'
import { authenticatedSession, database, serviceDatabase } from '@/lib/supabase'
import { staffEmailCredentials, staffEmailSession, staffInvitationLink, staffInvitationNoticePath, staffInvitationPath } from '@/modules/workspace/staff-invitation'
import { staffInvitationAuth, staffInvitationAvailability, staffMailer, verifiedInvitation } from '@/modules/workspace/staff-email'

export async function verifyStaffInvitation(form: FormData) {
  const input = Object.fromEntries(form)
  const credentials = staffEmailCredentials(input) ?? staffEmailSession(input)
  if (!credentials) redirect(staffInvitationNoticePath(inviteCode(input.invite), 'incomplete'))

  const { invite, type } = credentials
  const availability = await staffInvitationAvailability(invite)
  if (availability !== 'active') redirect(staffInvitationNoticePath(invite, availability))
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

export async function setStaffPassword(form: FormData) {
  const invite = inviteCode(form.get('invite'))
  if (!invite) redirect(staffInvitationNoticePath(undefined, 'incomplete'))
  const { db } = await authenticatedSession(invite)
  const eligibility=await verifiedInvitation(db,invite)
  if (eligibility.error) redirect(staffInvitationNoticePath(invite,'unavailable'))
  if (!eligibility.detail) redirect(staffInvitationNoticePath(invite,'recipient'))
  if (eligibility.detail.needsPassword===false) redirect(invitePath('/join',invite))

  const password = z.string().min(8).max(128).safeParse(form.get('password'))
  const retry = staffInvitationPath+'?password=1&notice=password&invite='+invite
  if (!password.success || password.data!==form.get('confirm_password')) redirect(retry)
  const { error } = await db.auth.updateUser({ password: password.data })
  if (error) redirect(retry)
  redirect(invitePath('/join',invite))
}

export async function resendStaffSetup(form:FormData) {
  const email=z.string().trim().toLowerCase().pipe(z.email().max(254)).safeParse(form.get('email'))
  if (!email.success) redirect(staffInvitationNoticePath(undefined,'invalid-email'))
  const confirmation=staffInvitationNoticePath(undefined,'recovery-sent')
  const db=serviceDatabase()
  const mail=staffMailer()
  const app=canonicalAppOrigin()
  if (!db || !mail || !app || await passwordBudget(email.data,'recovery')!=='allowed') redirect(confirmation)
  const {data,error}=await db.rpc('refresh_staff_invitation_email',{invite_email:email.data})
  if (error) console.warn('Invitation recovery unavailable',{code:error.code})
  const link=staffInvitationLink(app,data)
  if (link) await mail(email.data,link).catch(()=>null)
  redirect(confirmation)
}
