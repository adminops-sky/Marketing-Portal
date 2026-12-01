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
  try {
    const result = await processCollectionPage(db,workspace,provider,api_key,page,{signal:AbortSignal.timeout(45_000)})
    switch (result.coverage) {
      case 'complete': return result.saved ? 'collectionComplete' : 'collectionEmpty'
      case 'partial': return result.saved ? 'collectionPartial' : 'collectionPartialEmpty'
      case 'restricted': return 'collectionRestricted'
      case 'unavailable': return 'collectionUnavailable'
      case 'credits_exhausted': return 'collectionSupplierCredits'
      case 'failed': return result.retryAfter ? 'collectionCooldown' : 'collectionSupplierFailed'
    }
  } catch {
    return 'collectionCommitFailed'
  }
}
