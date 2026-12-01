import 'server-only'
import { createClient } from '@supabase/supabase-js'
import { supabaseConfig } from '@/lib/config'
import type { ApplicationDatabase } from '@/lib/database'
import { serviceDatabase } from '@/lib/supabase'

const options = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  global: { fetch: (input: RequestInfo | URL, init?: RequestInit) =>
    fetch(input, { ...init, cache: 'no-store', signal: AbortSignal.timeout(15_000) }) },
}

export async function staffInvitationAvailability(invite: string) {
  const db = serviceDatabase()
  if (!db) return 'unavailable'
  const { data, error } = await db.rpc('staff_invitation_active', { invite_code: invite })
  if (error) return 'unavailable'
  return data === true ? 'active' : 'expired'
}

export function staffInvitationAuth() {
  const env = supabaseConfig()
  return env ? createClient<ApplicationDatabase>(env.url, env.key, options) : null
}

export function staffMailer() {
  const env = supabaseConfig()
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!env || !key) return null

  const admin = createClient(env.url, key, options)
  const auth = createClient(env.url, env.key, options).auth

  return async function sendInvitationEmail(email: string, redirectTo: string) {
    const { error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo })
    if (!error) return null
    if (error.code !== 'email_exists' && error.code !== 'user_already_exists') return error

    const existing = await auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false, emailRedirectTo: redirectTo },
    })
    return existing.error
  }
}
