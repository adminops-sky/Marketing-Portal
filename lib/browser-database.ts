import { supabaseConfig } from './config'
import type { ApplicationDatabase } from './database'

/** The browser's own database client for the signed-in person, or null without a sign-in. Its code loads here, after the page is already usable. */
export async function browserDatabase() {
  const config = supabaseConfig()
  if (!config) return null
  const { createBrowserClient } = await import('@supabase/ssr')
  const db = createBrowserClient<ApplicationDatabase>(config.url, config.key)
  const { data: { session } } = await db.auth.getSession()
  if (!session) return null
  // A channel that joins without the token joins as anon, and Postgres refuses it. The token is passed on here, because of two calls
  // of setAuth() without one, the first returns before the token is there.
  await db.realtime.setAuth(session.access_token)
  return db
}
