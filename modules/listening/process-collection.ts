import { setTimeout as delay } from 'node:timers/promises'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import type { ApplicationDatabase } from '../../lib/database.ts'
import { classificationSchema, classifierOptions, type Classification } from './classify.ts'
import { classifyWork, workClassifierSchema } from './work-classification.ts'
import { classifyCollectionPage, collectProviderPage, type CollectionProvider } from './creatorcrawl.ts'
import { collectionPlatforms, type CollectionResult } from './scrapecreators.ts'
import { readSignalClassifier } from './classifier-data.ts'

type Job = ApplicationDatabase['public']['Functions']['claim_listening_page']['Returns'][number]

async function finish(db: SupabaseClient<ApplicationDatabase>, job: Job, result: CollectionResult,
  evidence: Awaited<ReturnType<typeof classifyCollectionPage>>, signal: AbortSignal | undefined,
  provider: CollectionProvider, started: number) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const saved = result.coverage === 'failed'
      ? await db.rpc('finish_rate_limited_collection_page', { rid: job.run_id, charged: result.credits, retry_seconds: result.retryAfter ?? 5 })
      : await db.rpc('finish_collection_page', { rid: job.run_id, result: result.coverage, charged: result.credits, evidence,
        continuation: job.parent_signal_id ? null : result.cursor })
    const log = { operation: job.run_id, provider, attempt: attempt + 1, elapsedMs: Math.round(performance.now() - started) }
    if (!saved.error) {
      console.info('Collection finished', { ...log, state: result.coverage, credits: result.credits, signals: saved.data })
      return { coverage:result.coverage, saved:saved.data }
    }
    console.error('Collection commit failed', { ...log, code: saved.error.code })
    if (['23514', '22P02', '22P05', '22001', '22003'].includes(saved.error.code)) {
      // Preserve the provider charge even if its payload cannot be stored.
      const rejected = await db.rpc('finish_rate_limited_collection_page', { rid: job.run_id, charged: result.credits, retry_seconds: 5 })
      if (!rejected.error) return { coverage:'failed' as const, saved:rejected.data }
    }
    if (attempt < 2 && !signal?.aborted) await delay(500 * 2 ** attempt)
  }
  throw new Error('Collection result storage unavailable')
}

export async function processCollectionPage(db: SupabaseClient<ApplicationDatabase>, wid: string,
  provider: CollectionProvider, key: string, job: Job,
  {signal, env = process.env, request = fetch}: {
    signal?: AbortSignal; env?: Record<string,string | undefined>; request?: typeof fetch
  } = {}) {
  const started = performance.now()
  let result: CollectionResult = { coverage: 'failed', credits: 0, items: [], cursor: null }
  const platform = collectionPlatforms.find(name => name === job.platform)
  if (!signal?.aborted && platform && (!job.resuming || job.cursor_value) && (!job.parent_signal_id || job.parent_url)) {
    try {
      result = await collectProviderPage(provider, { platform, signal, reference: job.reference,
        cursor: job.cursor_value ?? null, parentUrl: job.parent_url ?? undefined }, key, request)
    } catch {
      // An ambiguous network failure may have incurred a charge. Do not replay it.
      result = { ...result, credits: null }
      console.error('Collection provider response unavailable', { operation: job.run_id, provider })
    }
  }
  const cached = new Map<string, Classification>()
  let settings: z.infer<typeof workClassifierSchema> | undefined
  let market: string | null = null
  if (result.items.length && !signal?.aborted) {
    const [prior, configuration, client] = await Promise.all([
      db.rpc('read_collection_classifications', { rid: job.run_id, external_ids: result.items.map(item => item.external_id) }),
      readSignalClassifier(db,wid),
      db.rpc('worker_market', { rid: job.run_id }),
    ])
    if (client.error) console.error('Client market unavailable', { code: client.error.code })
    market = client.data
    settings = workClassifierSchema.safeParse(configuration.data).data
    if (!settings) console.error('Signal classification settings unavailable', { code: configuration.error?.code })
    if (prior.error) {
      console.error('Signal classification cache unavailable', { code: prior.error.code })
    } else {
      for (const row of prior.data ?? []) {
        const parsed = classificationSchema.safeParse({ ...row, crisis_alert: row.alert_type === 'possible emergency' })
        if (parsed.success) cached.set(row.external_id, parsed.data)
      }
    }
  }
  const options = {...(settings && classifierOptions(settings,env.GEMINI_MODEL)),signal,request}
  const [evidence,categories] = await Promise.all([
    classifyCollectionPage(result.items,{...options,cached,market}),
    categorizePosts(),
  ])
  const settled = await finish(db,job,result,evidence.map(item=>{
    const category = categories.get(item.external_id)
    return category ? {...item,ai_post_category:category,ai_category_provider:options.provider} : item
  }),signal,provider,started)
  return { ...settled, retryAfter:result.retryAfter }

  async function categorizePosts() {
    if (!result.items.length || !options.key || options.provider==='off' || job.parent_signal_id || signal?.aborted) return new Map<string,string>()
    const {data,error} = await db.rpc('worker_competitor_posts',{rid:job.run_id,external_ids:result.items.map(item=>item.external_id)})
    if (error && error.code!=='PGRST202') console.warn('Competitor category settings unavailable',{code:error.code})
    const pending = new Set(data ?? [])
    return classifyWork('competitor',result.items.filter(item=>pending.has(item.external_id))
      .map(item=>({id:item.external_id,text:item.content})),options,settings?.competitor_categories)
  }
}

