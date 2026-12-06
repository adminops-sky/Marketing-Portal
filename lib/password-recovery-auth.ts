import 'server-only'
import { createClient } from '@supabase/supabase-js'
import { canonicalAppOrigin, supabaseConfig } from './config'
import { passwordBudget } from './password-budget'
import { passwordRecoveryLink } from './password-recovery'

export function recoveryAuth() {
  const env = supabaseConfig()
  if (!env) return null
  // Keep recovery sessions isolated from any account already signed in to this browser.
  return createClient(env.url, env.key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(15_000) }) },
  }).auth
}

export async function requestPasswordRecovery(email: string) {
  const auth = recoveryAuth()
  const redirectTo = passwordRecoveryLink(canonicalAppOrigin() ?? undefined)
  if (!auth || !redirectTo) return 'unavailable'
  const budget = await passwordBudget(email,'recovery')
  if (budget!=='allowed') return budget
  try {
    const { error } = await auth.resetPasswordForEmail(email, { redirectTo })
    if (!error) return 'sent'
    if (error.status === 429) return 'cooldown'
    return 'failed'
  } catch {
    return 'failed'
  }
}
