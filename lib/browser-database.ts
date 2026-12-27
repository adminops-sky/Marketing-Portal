import { supabaseConfig } from './config'
import type { ApplicationDatabase } from './database'

/** The browser's own database client, for Realtime. Its code loads here, after the page is already usable. */
export async function browserDatabase() {
  const config = supabaseConfig()
  if (!config) return null
  const { createBrowserClient } = await import('@supabase/ssr')
  return createBrowserClient<ApplicationDatabase>(config.url, config.key)
}
