'use server'

import { createClient } from '@supabase/supabase-js'
import { redirect } from 'next/navigation'
import { supabaseConfig } from '@/lib/config'
import { passwordBudget } from '@/lib/password-budget'
import { authenticated } from '@/lib/supabase'
import { loginInput } from '@/modules/workspace/contracts'

type PasswordField = 'current_password' | 'password' | 'confirm_password'
type ChangePasswordState = { error?: string; field?: PasswordField; success?: true }

const unavailable = { error: 'We couldn’t change your password. Try again in a moment.' }
const limited = { error: 'Too many attempts. Wait a few minutes and try again.' }
const incorrect: ChangePasswordState = { field: 'current_password', error: 'Your current password is incorrect.' }
const reused: ChangePasswordState = { field: 'password', error: 'Choose a password different from your current password.' }

export async function changePassword(_: ChangePasswordState, form: FormData): Promise<ChangePasswordState> {
  const { db, user } = await authenticated()
  const current = form.get('current_password')
  const password = loginInput.shape.password.safeParse(form.get('password'))
  if (typeof current !== 'string' || !current || current.length > 128) {
    return { field: 'current_password', error: 'Enter your current password.' }
  }
  if (!password.success) return { field: 'password', error: 'Enter a new password with eight to 128 characters.' }
  if (password.data !== form.get('confirm_password')) {
    return { field: 'confirm_password', error: 'Enter the same new password in both fields.' }
  }
  if (password.data === current) return reused

  const account = await db.auth.getUser()
  if (account.error || account.data.user?.id !== user) redirect('/login')
  const { email } = account.data.user
  const config = supabaseConfig()
  if (!config || !email) return unavailable

  const budget = await passwordBudget(email, 'change')
  if (budget !== 'allowed') return budget === 'limited' ? limited : unavailable

  // Auth only checks current_password in updateUser when the project option is enabled.
  // Verify independently without replacing the browser's session or its MFA assurance.
  const verification = createClient(config.url, config.key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(15_000) }) },
  }).auth
  const result = await verification.signInWithPassword({ email, password: current }).catch(() => null)
  if (result?.data.session) {
    const cleanup = await verification.signOut({ scope: 'local' }).catch(() => null)
    if (!cleanup || cleanup.error) console.error('Temporary password verification session cleanup failed')
  }
  if (result?.error?.status === 429) return limited
  if (result?.error?.code === 'invalid_credentials') return incorrect
  if (!result?.data.session || result.data.user?.id !== user || result.error) return unavailable

  const update = await db.auth.updateUser({ current_password: current, password: password.data }).catch(() => null)
  if (!update) return unavailable
  const { error } = update
  if (!error) return { success: true }
  if (error.status === 429) return limited
  if (error.code === 'current_password_mismatch') return incorrect
  if (error.code === 'same_password') return reused
  if (error.code === 'weak_password') {
    return { field: 'password', error: 'Choose a stronger password. Try a longer passphrase or a password manager.' }
  }
  if (error.code === 'reauthentication_needed' || error.code === 'insufficient_aal') {
    return { error: 'Sign out, sign in again, and retry the password change.' }
  }
  return unavailable
}
