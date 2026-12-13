import { redirect } from 'next/navigation'
import { afterAuthPath, authContinuation, invitePath } from '@/lib/invite-continuation'
import { passwordSetupSession } from '@/lib/supabase'
import { verifiedInvitation } from '@/modules/workspace/staff-email'
import { staffInvitationNoticePath } from '@/modules/workspace/staff-invitation'

// Check again on submission. A query parameter alone must never enable password changes.
export async function staffPasswordSetup(continuation: ReturnType<typeof authContinuation>) {
  const { invite, authorizationId } = continuation
  const { db, email, approval } = await passwordSetupSession(invite, authorizationId)
  if (!invite) {
    if (approval !== 'password-required') redirect(afterAuthPath(continuation))
    return { db, email, detail: null }
  }
  const { detail, error } = await verifiedInvitation(db, invite)
  if (error) redirect(staffInvitationNoticePath(invite, 'unavailable'))
  if (!detail) redirect(staffInvitationNoticePath(invite, 'recipient'))
  if (!detail.needsPassword) redirect(invitePath('/join', invite))
  return { db, email, detail }
}
