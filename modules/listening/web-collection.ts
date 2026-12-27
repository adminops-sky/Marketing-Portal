import { after } from 'next/server'
import 'server-only'
import { serviceDatabase } from '@/lib/supabase'
import { processCollectionPage } from './process-collection'

export async function collectQueuedPage(workspace: string, run: string) {
  const db = serviceDatabase()
  if (!db) return 'collectionServerSetup'
  const { data, error } = await db.rpc('claim_web_collection_page',{ wid:workspace, target_id:run })
  if (error) {
    console.error('Collection claim failed', {code:error.code})
    return error.code === 'PGRST202' ? 'migration' : 'server'
  }
  const job = data?.[0]
  if (!job) return 'collectionWaiting'
  const { api_key, provider, ...page } = job
  // The provider can take 45 seconds. The page answers now, and the source shows the outcome.
  after(async () => {
    try {
      await processCollectionPage(db,workspace,provider,api_key,page,{signal:AbortSignal.timeout(45_000)})
    } catch (problem) {
      // Nobody waits for this answer any more, so the log is the only place that names the cause.
      console.error('Collection stopped', {operation:page.run_id,provider,reason:problem instanceof Error ? problem.name : 'unknown'})
    }
  })
  return 'collectionStarted'
}
