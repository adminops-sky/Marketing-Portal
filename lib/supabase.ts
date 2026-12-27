import 'server-only'
import { createServerClient } from '@supabase/ssr'
import { createClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { cache } from 'react'
import type { ApplicationDatabase } from './database'
import { supabaseConfig } from './config'
import { authContinuation, authPagePath } from './invite-continuation'
import { profileAvatarRevision } from '@/modules/workspace/profile-avatar'

export function serviceDatabase() {
  const env = supabaseConfig()
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!env || !key) return null
  return createClient<ApplicationDatabase>(env.url,key,{
    auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false},
    global:{fetch:(input,init)=>fetch(input,{...init,cache:'no-store',signal:AbortSignal.timeout(8000)})},
  })
}

// Postgres stops a signed-in statement after 8 seconds, so a data request still open at 15 is a lost connection.
// Account requests keep their own limits: ending one early could drop a session that was just created.
const limitedFetch:typeof fetch = (input,init) => fetch(input,
  new URL(input instanceof Request ? input.url : input).pathname.startsWith('/rest/') ? {
    ...init,signal:AbortSignal.any([AbortSignal.timeout(15_000),...(init?.signal ? [init.signal] : [])]),
  } : init)

export async function database() {
  const env = supabaseConfig()
  if (!env) redirect('/?setup=1')
  const jar = await cookies()
  return createServerClient<ApplicationDatabase>(env.url, env.key, {
    global: { fetch: limitedFetch },
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (updates) => {
        try {
          for (const { name, value, options } of updates) jar.set(name, value, options)
        } catch {
          // Server Components depend on the proxy to persist refreshed cookies.
        }
      },
    },
  })
}

export type Database = Awaited<ReturnType<typeof database>>

/** This request's client, or null for a visitor without a session. The session is not verified yet: show nothing read with it before `authenticated` has answered. */
export const sessionDatabase = cache(async () => {
  const db = await database()
  const { data } = await db.auth.getSession()
  return data.session ? db : null
})

export async function accountApproval(db: Database) {
  const { data, error } = await db.rpc('my_account_approval')
  if (error) {
    console.error('Account approval lookup failed', { code: error.code })
    return 'unavailable' as const
  }
  return data
}

export const currentPortalSession = cache(async () => {
  const db = await sessionDatabase()
  if (!db) return null
  // The database verifies the token itself, so the two checks need not wait for each other. Both have to pass.
  const [{ data, error }, approval] = await Promise.all([db.auth.getClaims(), accountApproval(db)])
  const user = data?.claims.sub
  if (error || !user) return null
  const name = data.claims.user_metadata?.display_name
  const displayName = typeof name === 'string' ? name.trim().slice(0,80) : ''
  return { db, user, approval, sessionId: data.claims.session_id, email: data.claims.email ?? '', displayName,
    avatarRevision:profileAvatarRevision(data.claims.user_metadata) }
})

export const passwordSetupSession = cache(async (invite?: string, authorizationId?: string) => {
  const session = await currentPortalSession()
  if (!session) redirect(authPagePath('/login', authContinuation(invite, authorizationId)))
  return session
})

export const authenticatedSession = cache(async (invite?: string, authorizationId?: string) => {
  const session = await passwordSetupSession(invite,authorizationId)
  if (session.approval === 'password-required') {
    redirect(authPagePath('/auth/staff-invitation',authContinuation(invite,authorizationId)))
  }
  return session
})

export const authenticated = cache(async (invite?: string, authorizationId?: string) => {
  const session = await authenticatedSession(invite,authorizationId)
  const { approval } = session
  const continuation = authContinuation(invite,authorizationId)
  if (approval === 'missing') redirect(authPagePath('/login',continuation,'session-ended'))
  // A database problem says nothing about the account. The error screen keeps the address and can try again.
  if (approval === 'unavailable') throw new Error('Account status unavailable')
  if (approval !== 'approved') redirect(authPagePath('/pending-approval',continuation))
  return session
})
