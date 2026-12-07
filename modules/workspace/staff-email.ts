import 'server-only'
import { z } from 'zod'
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
  const result=await db.rpc('staff_invitation_link_status',{invite_code:invite})
  if (!result.error) return result.data==='cancelled'?'cancelled':result.data==='active'?'active':'expired'
  if (!['PGRST202','42883'].includes(result.error.code)) return 'unavailable'
  const {data,error}=await db.rpc('staff_invitation_active',{invite_code:invite})
  return error?'unavailable':data===true?'active':'expired'
}

export function staffInvitationAuth() {
  const env = supabaseConfig()
  return env ? createClient<ApplicationDatabase>(env.url, env.key, options) : null
}

const recipient=z.object({workspace:z.string(),role:z.string(),needsPassword:z.boolean()})

export async function verifiedInvitation(db:ReturnType<typeof staffInvitationAuth>,invite:string) {
  if (!db) return {detail:null,error:true}
  const {data,error}=await db.rpc('staff_invitation_recipient',{invite_code:invite})
  if (error && ['PGRST202','42883'].includes(error.code)) {
    const legacy=await db.rpc('can_accept_workspace_invite',{invite_code:invite})
    return {detail:legacy.data?{workspace:'',role:'',needsPassword:undefined}:null,error:!!legacy.error}
  }
  return {detail:recipient.safeParse(data).data ?? null,error:!!error}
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
