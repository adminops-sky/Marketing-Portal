import { z } from 'zod'
import { classifySignals, type Classification } from './classify.ts'
import { collectPage, collectionDeadline, normalizeEvidence, providerEnvelope, providerRetrySeconds, requestCredits, safeLink, validateReference,
  type CollectionResult, type EvidenceItem, type Platform } from './scrapecreators.ts'

export const collectionProviders = ['creatorcrawl', 'scrapecreators'] as const
export type CollectionProvider = typeof collectionProviders[number]

const feeds: Record<Platform, string> = {
  facebook_group: '/facebook/group/posts',
  facebook_page: '/facebook/profile/posts',
  instagram: '/v2/instagram/user/posts',
  tiktok: '/v2/tiktok/profile/videos',
  tiktok_search: '/tiktok/search/keyword',
}
const comments: Record<Platform, string> = {
  facebook_group: '/facebook/post/comments',
  facebook_page: '/facebook/post/comments',
  instagram: '/v2/instagram/post/comments',
  tiktok: '/v2/tiktok/video/comments',
  tiktok_search: '/v2/tiktok/video/comments',
}

const creatorEnvelope = providerEnvelope.extend({
  data: z.union([z.array(z.unknown()), providerEnvelope]).optional(),
  page: providerEnvelope.optional(),
  meta: providerEnvelope.optional(),
})

type PageRequest = { platform: Platform; reference: string; cursor: string | null; parentUrl?: string; signal?: AbortSignal }
type ClassificationOptions = Parameters<typeof classifySignals>[1]
type ClassifiedItem = EvidenceItem & Partial<Classification> & { alert_type?: 'possible emergency' | 'complaint' }

function normalizeItem(item: EvidenceItem, classifications: ReadonlyMap<string, Classification>): ClassifiedItem {
  const classification = classifications.get(item.external_id)
  if (!classification) return item
  const { crisis_alert: crisis, ...fields } = classification
  const alert = crisis ? 'possible emergency' : ['negative', 'sarcasm'].includes(fields.sentiment) ? 'complaint' : undefined
  return { ...item, ...fields, alert_type: alert }
}

export async function classifyCollectionPage(items: EvidenceItem[], options?: ClassificationOptions) {
  const classifications = await classifySignals(items, options)
  return items.map(item => normalizeItem(item, classifications))
}

async function collectCreatorCrawl({ platform, reference: rawReference, cursor, parentUrl, signal }: PageRequest, key: string, request: typeof fetch): Promise<CollectionResult> {
  const reference = validateReference(platform, rawReference)
  const parent = safeLink(parentUrl)
  if (parentUrl && !parent) throw new Error('Invalid post URL')
  const search = platform === 'tiktok_search' && !parent
  const url = new URL(parent ? comments[platform] : feeds[platform], 'https://api.creatorcrawl.com')
  if (parent) url.searchParams.set('url', parent)
  // The region only says where the request comes from. Videos of other countries come in too.
  else if (search) url.search = String(new URLSearchParams({ query: reference, region: 'EG', date_posted: 'this-month', sort_by: 'date-posted' }))
  else if (platform === 'facebook_page' && /^\d+$/.test(reference)) url.searchParams.set('pageId', reference)
  else if (platform === 'facebook_page') url.searchParams.set('url', 'https://www.facebook.com/' + reference)
  else url.searchParams.set(platform === 'facebook_group' ? 'group_id' : 'handle', reference)
  if (cursor) url.searchParams.set(platform === 'instagram' && !parent ? 'next_max_id' : 'cursor', cursor)

  const response = await request(url, { headers: { Authorization: `Bearer ${key}` }, signal: collectionDeadline(signal), redirect: 'error' })
  const payload = creatorEnvelope.safeParse(await response.json().catch(() => undefined)).data
  const detail = Array.isArray(payload?.data) ? undefined : payload?.data
  const header = ['x-credits-used', 'x-credits-charged'].map(name => response.headers.get(name)).find(value => value && /^\d{1,9}$/.test(value))
  const charged = header ? Number(header) : [payload, payload?.meta, detail].map(part => part?.credits_charged ?? part?.credits_used).find(price => price != null)
  const status = payload?.errorStatus ?? detail?.errorStatus ?? response.status
  const empty = (coverage: CollectionResult['coverage']): CollectionResult =>
    ({ coverage, credits: requestCredits(charged, status, response.status), items: [], cursor: null })
  if (status === 402) return empty('credits_exhausted')
  if (status === 401 || status === 403 || response.status === 401 || response.status === 403) return empty('restricted')
  if (status === 404) return empty('unavailable')
  if (status === 429) return { ...empty('failed'), retryAfter: providerRetrySeconds(response.headers.get('Retry-After')) || 30 }
  if (!response.ok || !payload || payload.success === false || payload.error || detail?.success === false || detail?.error) return empty('failed')

  const page = detail ?? payload
  const rows = Array.isArray(payload.data) ? payload.data : parent ? page.comments ?? page.items : page.items ?? page.posts ?? page.videos
  if (!rows) return empty('failed')
  const items = [...new Map(rows.slice(0, 100).flatMap(raw => {
    const item = normalizeEvidence(raw, { parentUrl: parent ?? undefined, fallbackUrl: id => {
      if (platform === 'tiktok' && /^\d+$/.test(id)) return `https://www.tiktok.com/@${reference}/video/${id}`
      return ''
    } })
    if (!item || (search && !/^\d+$/.test(item.external_id))) return []
    // The link of the answer names the writer. TikTok opens a video by its number alone.
    if (search) item.url = 'https://www.tiktok.com/@_/video/' + item.external_id
    return [[item.external_id, item] as const]
  })).values()]
  // Nothing readable among the rows means that the provider changed its answers, not that the page has no posts.
  if (rows.length && !items.length) return empty('failed')
  const more = payload.page?.has_more ?? page.has_more ?? page.has_next_page
  const next = more === false || more === 0 || payload.page?.cursor === null ? null
    : payload.page?.cursor ?? page.next_cursor ?? page.next_max_id ?? page.cursor ?? page.next_page_id ?? null
  return {
    items, coverage: next || more || items.length !== rows.length ? 'partial' : 'complete',
    // The selected CreatorCrawl endpoints use the standard one-credit successful request price.
    credits: charged ?? 1,
    cursor: next && next !== cursor && !next.includes('\x00') ? next : null,
  }
}

export function collectProviderPage(provider: CollectionProvider, input: PageRequest, key: string, request: typeof fetch = fetch): Promise<CollectionResult> {
  return provider === 'creatorcrawl' ? collectCreatorCrawl(input, key, request)
    : collectPage(input.platform, input.reference, key, request, input.cursor, input.parentUrl, input.signal)
}
