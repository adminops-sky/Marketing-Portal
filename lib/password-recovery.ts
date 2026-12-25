import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { workspaceRoles, type Role } from '../modules/workspace/contracts.ts'
import { appOrigin } from './config.ts'

export const resetPasswordPath = '/auth/reset-password'
export const recoveryEmail = z.string().trim().toLowerCase().pipe(z.email().max(254))

export function passwordRecoveryLink(configuredOrigin: string | undefined) {
  const origin = appOrigin(configuredOrigin)
  return origin ? new URL(resetPasswordPath, origin).href : null
}

export function passwordRecoveryCredentials({ token_hash, type }: Record<string, unknown>) {
  if (type !== 'recovery' || typeof token_hash !== 'string' || !/^[A-Za-z0-9_-]{20,512}$/.test(token_hash)) return null
  return { token_hash, type }
}

type DirectoryMember = { member_id: string; member_role: string; email: string | null }

export function staffRecoveryRecipient(actorRole: Role, actor: string, member: string, row: DirectoryMember | null) {
  if (!row || row.member_id !== member || member === actor || row.member_role === 'owner') return null
  if (actorRole !== 'owner' && (actorRole !== 'admin' || ['admin', 'md'].includes(row.member_role))) return null
  if (!workspaceRoles.some(role => role === row.member_role)) return null
  return recoveryEmail.safeParse(row.email).data ?? null
}

type RecoveryCredentials = NonNullable<ReturnType<typeof passwordRecoveryCredentials>>

export const recoverySession = z.object({
  type:z.literal('recovery'), refresh_token:z.string().regex(/^[A-Za-z0-9_-]{12,512}$/), email:recoveryEmail,
})

export async function completePasswordRecovery(auth: Pick<SupabaseClient['auth'], 'verifyOtp' | 'updateUser' | 'refreshSession'>,
  credentials: RecoveryCredentials | z.infer<typeof recoverySession>, password: string) {
  const { data, error } = 'refresh_token' in credentials
    ? await auth.refreshSession({refresh_token:credentials.refresh_token})
    : await auth.verifyOtp(credentials)
  if (error?.status === 429) return 'rate'
  if (error || !data.session) return 'invalid'

  if ('email' in credentials && data.user?.email?.toLowerCase()!==credentials.email) return 'invalid'
  const update = await auth.updateUser({ password })
  if (update.error?.code === 'same_password' || update.error?.code === 'weak_password') return 'password'
  if (update.error) return 'failed'
  return 'updated'
}
