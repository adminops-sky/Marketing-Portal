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

  const db = createClient<ApplicationDatabase>(config.url, secret, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const bucket = (identity: string) => {
    const hash = createHmac('sha256', secret).update(identity).digest('hex')
    return [hash.slice(0,8), hash.slice(8,12), hash.slice(12,16), hash.slice(16,20), hash.slice(20,32)].join('-')
  }
  // Bind the limit to the trusted ingress address so attempts from one network
  // cannot lock the account for staff signing in from a different network.
  const identity = ip + '\n' + email.toLowerCase()
  const signal = AbortSignal.timeout(5000)
  const [account, network] = await Promise.all([
    db.rpc('take_password_budget', { actor_id: bucket(purpose === 'sign-in' ? identity : purpose + '\n' + identity) }).abortSignal(signal),
    // One network trying many addresses. The limit leaves room for an office that shares an address.
    db.rpc('take_password_budget', { actor_id: bucket('network\n' + ip), max_requests: 100 }).abortSignal(signal),
  ])
  // A database that has not been updated yet has only the per-account limit.
  const networkError = network.error?.code === 'PGRST202' ? null : network.error
  const error = account.error ?? networkError
  if (error) {
    console.error('Authentication budget lookup failed',{code:error.code})
    return 'unavailable'
  }
  return account.data === true && network.data !== false ? 'allowed' : 'limited'
}
