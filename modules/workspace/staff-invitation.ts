import { appOrigin } from '../../lib/config.ts'
import { inviteCode } from '../../lib/invite-continuation.ts'

export const staffInvitationPath = '/auth/staff-invitation'

export const staffInvitationNotices = {
  cancelled: 'This invitation was cancelled. Ask your inviter to send a new one.',
  expired: 'This invitation has expired, was replaced, or has already been accepted. Ask your workspace administrator to resend it.',
  incomplete: 'This email link is incomplete. Ask your workspace administrator to resend it.',
  rate: 'Too many verification attempts. Wait a few minutes and reopen the link from your email.',
  recipient: 'This invitation is unavailable to the verified account. Ask your workspace administrator to check the email address and resend it.',
  unavailable: 'We couldn’t check this invitation. Reopen the link in a moment or contact your workspace administrator.',
  verification: 'This email verification link has expired or was already used. Ask your workspace administrator to resend it.',
}

type StaffInvitationNotice = keyof typeof staffInvitationNotices

export function staffInvitationNotice(value: unknown) {
  if (typeof value === 'string' && Object.hasOwn(staffInvitationNotices, value)) return value as StaffInvitationNotice
}

export function staffInvitationNoticePath(invite: string | undefined, notice: StaffInvitationNotice) {
  const query = new URLSearchParams({ notice })
  if (invite) query.set('invite', invite)
  return staffInvitationPath + '?' + query
}

export function staffInvitationLink(configuredOrigin: string | undefined, value: unknown) {
  const origin = appOrigin(configuredOrigin)
  const invite = inviteCode(value)
  if (!origin || !invite) return null
  const link = new URL(staffInvitationPath, origin)
  link.searchParams.set('invite', invite)
  return link.href
}

export function staffEmailCredentials(input: Record<string, unknown>) {
  const invite = inviteCode(input.invite)
  const { type, token_hash } = input
  if (!invite || (type !== 'invite' && type !== 'email') || typeof token_hash !== 'string'
    || !/^[A-Za-z0-9_-]{20,512}$/.test(token_hash)) return null
  return { invite, type, token_hash }
}

export function staffEmailSession(input: Record<string, unknown>) {
  const invite = inviteCode(input.invite)
  const { type, refresh_token } = input
  if (!invite || (type !== 'invite' && type !== 'magiclink') || typeof refresh_token !== 'string'
    || !/^[A-Za-z0-9_-]{12,512}$/.test(refresh_token)) return null
  return { invite, type, refresh_token }
}

export function staffEmailRedirectFragment(invite: string, fragment: string) {
  const params = new URLSearchParams(fragment.replace(/^#/, ''))
  const session = staffEmailSession({ invite, type: params.get('type'), refresh_token: params.get('refresh_token') })
  if (session && params.getAll('type').length === 1 && params.getAll('refresh_token').length === 1) {
    return { session }
  }
  if (params.get('error_code') === 'otp_expired') return { notice: 'verification' as const }
  return { notice: 'incomplete' as const }
}

export function invitationNextStep(approval: string | null, { hasCode, recipient }: {
  hasCode: boolean
  recipient: { needsPassword: boolean | undefined } | null
}) {
  if (approval === null || approval === 'missing') return 'identify'
  if (approval === 'unavailable' || approval === 'disabled' || (hasCode && !recipient)) return 'unavailable'
  if (approval === 'password-required' || recipient?.needsPassword) return 'password'
  return 'accept'
}

export function inviteCreationError(code:string|undefined,codeOnlySuperAdmin:boolean) {
  if (code==='42501' && codeOnlySuperAdmin)
    return 'This database may require email delivery for Super Admin invitations. Choose Send setup email or check your workspace access.'
  switch (code) {
    case '42501': return 'Your current access does not allow this invitation or replacing the pending invitation.'
    case 'PT409': return 'This role was archived. Choose another role.'
    case '23505': return 'That email already belongs to a workspace member.'
    case 'PT429': return 'Too many invitations. Wait a minute and try again.'
    case '23503': return 'Choose an eligible manager and department from this workspace.'
    case '23514': return 'Check the invitation fields and the workspace’s pending invitation limit.'
    case 'PGRST202':
    case '42883': return 'Staff invitations require the latest workspace database update.'
    default: return 'The invitation could not be created. Refresh and try again.'
  }
}

export function invitationDeliveryResult(error: { status?: number; code?: string } | null) {
  if (!error) return 'accepted'
  if (error.status === 429 || error.code === 'over_email_send_rate_limit') return 'rate_limited'
  return 'failed'
}

type InvitationRow = { invitation_id?: string; workspace_id:string; email:string; status:string }

export function invitationRowKey({ invitation_id,workspace_id,email }: InvitationRow) {
  // The legacy RPC returns one row per normalized email in the workspace.
  return invitation_id ?? 'legacy:'+workspace_id+':'+email.trim().toLowerCase()
}

export function recentInvitationRows<T extends InvitationRow>(rows: readonly T[]) {
  const seen = new Set<string>()
  return rows.filter(row => {
    const id = invitationRowKey(row)
    if (seen.has(id)) return false
    seen.add(id)
    return row.status !== 'cancelled'
  })
}
