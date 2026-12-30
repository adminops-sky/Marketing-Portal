import 'server-only'
import type { Database } from '@/lib/supabase'

/** Supabase remembers a consent for good and then skips the consent page. This ends every consent whose agent has no workspace any more,
    because access was revoked or ran out, so that Supabase asks again. False: some could not be checked or ended. */
export async function endUnusedConsents(db: Database) {
  // In this order: a new connection saves its workspace before Supabase saves the consent, so it never looks unused here.
  const consents = await db.auth.oauth.listGrants()
  const connected = await db.rpc('connected_agents')
  // The client hands on the answer of the service as it came.
  if (consents.error || connected.error || !Array.isArray(consents.data)) return false
  const ended = await Promise.all(consents.data.filter(({client})=>!connected.data.includes(client.id))
    .map(({client})=>db.auth.oauth.revokeGrant({clientId:client.id})))
  return ended.every(({error})=>!error)
}
