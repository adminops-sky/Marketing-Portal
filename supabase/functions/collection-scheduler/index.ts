import { createClient } from '@supabase/supabase-js'
import type { CollectionDatabase } from '../../../lib/database-shared.ts'
import { collectionProviders, type CollectionProvider } from '../../../modules/listening/creatorcrawl.ts'
import { processCollectionPage } from '../../../modules/listening/process-collection.ts'

declare const Deno: {
  env: { get(key: string): string | undefined }
  serve(handler: (request: Request) => Promise<Response>): void
}

const url = Deno.env.get('SUPABASE_URL')
const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
if (!url || !key) throw new Error('Collection scheduler database configuration is missing')

const db = createClient<CollectionDatabase>(url, key, {
  auth: { autoRefreshToken: false, persistSession: false },
})
const env = {
  GEMINI_MODEL: Deno.env.get('GEMINI_MODEL'),
}

async function collect(wid: string, provider: CollectionProvider, target: string | null, signal: AbortSignal) {
  const lease = await db.rpc('renew_collection_provider_lease', { wid, provider_name: provider })
  if (lease.error) throw new Error('Collection lease unavailable')
  const credential = await db.rpc('worker_collection_provider_key', { wid, provider_name: provider })
  if (credential.error) throw new Error('Collection credential unavailable')
  if (!credential.data) return false
  if (!target) {
    const queued = await db.rpc('enqueue_due_collections', { wid })
    if (queued.error) throw new Error('Could not queue scheduled collections')
  }
  if (signal.aborted) return false
  const claimed = await db.rpc('claim_hosted_collection_page', { wid, provider_name: provider, target_id: target })
  if (claimed.error) throw new Error('Could not claim scheduled collection')
  const job = claimed.data?.[0]
  if (!job) return false
  await processCollectionPage(db, wid, provider, credential.data, job, { env, signal })
  return true
}

Deno.serve(async request => {
  if (request.method !== 'POST') return new Response(null, { status: 405 })
  const candidate = request.headers.get('x-collection-scheduler-secret')
  if (!candidate || !/^[0-9a-f]{64}$/.test(candidate)) return new Response(null, { status: 401 })
  const authorization = await db.rpc('authorize_collection_scheduler', { candidate })
  if (authorization.error) return new Response(null, { status: 503 })
  if (!authorization.data) return new Response(null, { status: 401 })

  const due = await db.rpc('hosted_collection_workspaces').limit(5)
  if (due.error) {
    console.error('Scheduled collection lookup failed', { code: due.error.code })
    return new Response(null, { status: 503 })
  }
  const signal = AbortSignal.timeout(85_000)
  const results = await Promise.allSettled((due.data ?? []).map(row => {
    const provider = collectionProviders.find(value => value === row.provider)
    return provider ? collect(row.workspace_id, provider, row.target_id, signal) : false
  }))
  const failed = results.filter(result => result.status === 'rejected')
  for (const result of failed) console.error('Scheduled collection failed', { error: String(result.reason) })
  return Response.json({
    processed: results.filter(result => result.status === 'fulfilled' && result.value).length,
    failed: failed.length,
  }, { status: failed.length ? 503 : 200 })
})
