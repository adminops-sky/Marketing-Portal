'use server'

import { redirect } from 'next/navigation'
import { completePasswordRecovery, passwordRecoveryCredentials, recoverySession, resetPasswordPath } from '@/lib/password-recovery'
import { recoveryAuth } from '@/lib/password-recovery-auth'
import { loginInput } from '@/modules/workspace/contracts'

export async function resetPassword(_state: { error?: string }, form: FormData): Promise<{ error?: string }> {
  const input=Object.fromEntries(form)
  const credentials = passwordRecoveryCredentials(input) ?? recoverySession.safeParse(input).data
  if (!credentials) redirect(resetPasswordPath)
  const password = loginInput.shape.password.safeParse(form.get('password'))
  if (!password.success) return { error: 'Enter a password with eight to 128 characters.' }
  if (password.data !== form.get('confirm_password')) return { error: 'Enter the same password in both fields.' }

  const auth = recoveryAuth()
  const result = auth ? await completePasswordRecovery(auth, credentials, password.data).catch(() => 'failed') : 'failed'
  redirect(resetPasswordPath + '?notice=' + result)
}
