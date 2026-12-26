'use server'

import { redirect } from 'next/navigation'
import { checkAuthForm, type AuthState } from '@/lib/auth-forms'
import { completePasswordRecovery, passwordRecoveryCredentials, recoverySession, resetPasswordPath } from '@/lib/password-recovery'
import { recoveryAuth } from '@/lib/password-recovery-auth'

export async function resetPassword(_state: AuthState, form: FormData): Promise<AuthState> {
  const input = Object.fromEntries(form)
  const { data, state } = checkAuthForm('refresh_token' in input ? 'reset' : 'newPassword', form)
  if (state) return state
  const credentials = passwordRecoveryCredentials(input) ?? recoverySession.safeParse(input).data
  if (!credentials) redirect(resetPasswordPath)

  const auth = recoveryAuth()
  const result = auth ? await completePasswordRecovery(auth, credentials, data.password).catch(() => 'failed') : 'failed'
  redirect(resetPasswordPath + '?notice=' + result)
}
