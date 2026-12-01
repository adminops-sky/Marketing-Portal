import 'server-only'

import { createHmac } from 'node:crypto'
import { isIP } from 'node:net'
import { createClient } from '@supabase/supabase-js'
import { headers } from 'next/headers'
import { supabaseConfig } from './config'
import type { ApplicationDatabase } from './database'

export async function passwordBudget(email: string, purpose: 'sign-in' | 'recovery' | 'change' = 'sign-in') {
  const config = supabaseConfig()
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!config || !secret || process.env.VERCEL !== '1') return 'allowed'
  const ip = (await headers()).get('x-vercel-forwarded-for')?.trim()
  if (!ip || !isIP(ip)) return 'allowed'

  // Bind the limit to the trusted ingress address so attempts from one network
  // cannot lock the account for staff signing in from a different network.
  const identity = ip + '\n' + email.toLowerCase()
  const hash = createHmac('sha256', secret).update(purpose === 'sign-in' ? identity : purpose + '\n' + identity).digest('hex')
  const actor_id = [hash.slice(0,8), hash.slice(8,12), hash.slice(12,16), hash.slice(16,20), hash.slice(20,32)].join('-')
  const db = createClient<ApplicationDatabase>(config.url, secret, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const { data, error } = await db.rpc('take_password_budget', { actor_id }).abortSignal(AbortSignal.timeout(5000))
  if (error) {
    console.error('Authentication budget lookup failed',{code:error.code})
    return 'unavailable'
  }
  return data === true ? 'allowed' : 'limited'
}
