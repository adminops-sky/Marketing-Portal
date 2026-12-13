import { z } from 'zod'

export const inviteCallbackCookie = 'jupiter-invite-callback'
export const authorizationCallbackCookie = 'jupiter-authorization-callback'
export const inviteCallbackPath = '/auth/callback'
export const signupConfirmationPath = '/auth/confirm-email'
export const authContinuationCookiePath = '/auth'
// Supabase authorization request IDs are opaque and are sent in URL paths.
export const oauthAuthorizationId = z.string().min(32).max(128).regex(/^[A-Za-z0-9_-]+$/)

export function inviteCode(value: unknown) {
  if (typeof value !== 'string') return undefined
  const code = value.trim()
  return /^[a-f0-9]{64}$/.test(code) ? code : undefined
}

export function invitePath(path: '/join' | '/login', value?: unknown, notice?: string) {
  const params = new URLSearchParams()
  const code = inviteCode(value)
  if (notice) params.set('notice',notice)
  if (code) params.set('invite',code)
  const query = params.toString()
  return query ? path+'?'+query : path
}

export function authContinuation(invite: unknown, authorizationId: unknown) {
  return { invite: inviteCode(invite), authorizationId: oauthAuthorizationId.safeParse(authorizationId).data }
}

type AuthContinuation = ReturnType<typeof authContinuation>

export function authPagePath(path: '/login' | '/register' | '/auth/forgot-password' | '/pending-approval' | '/auth/staff-invitation', continuation: AuthContinuation, notice?: string) {
  const params = new URLSearchParams()
  if (path === '/auth/staff-invitation') params.set('password','1')
  if (notice) params.set('notice', notice)
  if (continuation.invite) params.set('invite', continuation.invite)
  if (continuation.authorizationId) params.set('authorization_id', continuation.authorizationId)
  return params.size ? path + '?' + params.toString() : path
}

export function afterAuthPath({ invite, authorizationId }: AuthContinuation) {
  if (invite) return invitePath('/join', invite)
  if (authorizationId) return '/oauth/consent?authorization_id=' + authorizationId
  return '/'
}
