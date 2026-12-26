'use server'

import { createClient } from '@supabase/supabase-js'
import { redirect } from 'next/navigation'
import { checkAuthForm, type AuthState } from '@/lib/auth-forms'
import { supabaseConfig } from '@/lib/config'
import { passwordBudget } from '@/lib/password-budget'
import { authenticated } from '@/lib/supabase'
import { authLimited } from '@/lib/signup'

const unavailable: AuthState = { toast: 'We couldn’t change your password. Try again in a moment.' }
const incorrect: AuthState = { fields: { current_password: 'Your current password is incorrect.' } }
const reused: AuthState = { fields: { password: 'Choose a password different from your current one.' } }

export async function changePassword(_state: AuthState, form: FormData): Promise<AuthState> {
  const { db, user } = await authenticated()
  const { data, state } = checkAuthForm('changePassword', form)
  if (state) return state
  const { current_password: current, password } = data

  const account = await db.auth.getUser()
  if (account.error || account.data.user?.id !== user) redirect('/login')
  const { email } = account.data.user
  const config = supabaseConfig()
  if (!config || !email) return unavailable

  const budget = await passwordBudget(email, 'change')
  if (budget !== 'allowed') return budget === 'limited' ? authLimited : unavailable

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
  if (result?.error?.status === 429) return authLimited
  if (result?.error?.code === 'invalid_credentials') return incorrect
  if (!result?.data.session || result.data.user?.id !== user || result.error) return unavailable

  const update = await db.auth.updateUser({ current_password: current, password }).catch(() => null)
  if (!update) return unavailable
  const { error } = update
  if (!error) return { done: true }
  if (error.status === 429) return authLimited
  if (error.code === 'current_password_mismatch') return incorrect
  if (error.code === 'same_password') return reused
  if (error.code === 'weak_password') {
    return { fields: { password: 'Choose a stronger password. Try a longer phrase or a password manager.' } }
  }
  if (error.code === 'reauthentication_needed' || error.code === 'insufficient_aal') {
    return { message: 'Sign out, sign in again, and retry the password change.' }
  }
  return unavailable
}
