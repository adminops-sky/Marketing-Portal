import { z } from 'zod'

export const collectionPlatforms = ['instagram', 'facebook_page', 'facebook_group', 'tiktok', 'tiktok_search'] as const
export type Platform = typeof collectionPlatforms[number]

export function normalizeSearch(text: string) {
  return text.normalize('NFKC').toLowerCase()
    // Vowel marks, the stretching line, and hidden marks that only set the direction or keep letters apart.
    .replace(/[\u064b-\u065f\u0670\u0640\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').trim().replace(/\s+/g, ' ')
}

// People type these letters in more than one way. The search accepts each of them, so the stored text stays as it is: the
// categories of competitor posts are read from it.
const sameLetter: Record<string, string> = { ه:'هة', ة:'هة', و:'وؤ', ي:'يئ', ؤ:'وؤيئ', ئ:'وؤيئ' }
for (const [digit, arabic] of [...'٠١٢٣٤٥٦٧٨٩'].entries()) sameLetter[digit] = sameLetter[arabic] = digit + arabic

/** One pattern for each word of a search. A record matches when its search text has all of them, in any order. */
export function searchPatterns(term: string) {
  return normalizeSearch(term).split(' ').filter(Boolean).map(word => [...word]
    .map(char => sameLetter[char] ? '[' + sameLetter[char] + ']' : char.replace(/[\\^$.*+?()[\]{}|]/, '\\$&')).join(''))
}

/** The same rules as the check on the table "sources". */
export function validateReference(platform: Platform, value: string) {
  if (platform === 'tiktok_search') {
    const word = value.trim()
    if (!/^[^@\p{Cc}\p{Zl}\p{Zp}]{2,80}$/u.test(word)) throw new Error('Enter a search word of 2 to 80 letters, without the @ sign.')
    return word
  }
  const reference = value.trim().replace(/^@/, '')
  const pattern = platform === 'facebook_group' ? /^[0-9]{3,40}$/ : /^[a-zA-Z0-9._]{1,80}$/
  if (!pattern.test(reference)) throw new Error(platform === 'facebook_group' ? 'Enter the number of the group, not its name or link.'
    : 'Enter the handle from the link of the page or profile, such as somepage, not the whole link. Only English letters, numbers, dots and underscores.')
  return reference.toLowerCase()
}

const posts = z.object({
  id: z.union([z.string().min(1), z.number().int().safe()]).optional(),
  post_id: z.union([z.string().min(1), z.number().int().safe()]).optional(),
  cid: z.union([z.string().min(1), z.number().int().safe()]).optional(),
  aweme_id: z.union([z.string().min(1), z.number().int().safe()]).optional(),
  code: z.string().regex(/^[A-Za-z0-9_-]+$/).optional(),
  caption: z.object({ text: z.string().nullish() }).nullish(),
  text: z.string().nullish(),
  url: z.string().nullish(),
  permalink: z.string().nullish(),
  like_count: z.number().nonnegative().nullish(),
  reactionCount: z.number().nonnegative().nullish(),
  reaction_count: z.number().nonnegative().nullish(),
  comment_like_count: z.number().nonnegative().nullish(),
  digg_count: z.number().nonnegative().nullish(),
  comment_count: z.number().nonnegative().nullish(),
  commentCount: z.number().nonnegative().nullish(),
  taken_at: z.number().nullish(),
  publishTime: z.number().nullish(),
  create_time: z.number().nullish(),
  desc: z.string().nullish(),
  share_count: z.number().nonnegative().nullish(),
  view_count: z.number().nonnegative().nullish(),
  shareCount: z.number().nonnegative().nullish(),
  videoViewCount: z.number().nonnegative().nullish(),
  created_at: z.string().nullish(),
  parent_publication_time: z.string().nullish(),
})
const cursorValue = z.union([z.string().max(4096), z.number().int().safe().transform(String)])
export const providerEnvelope = z.object({
  success: z.boolean().optional(),
  errorStatus: z.number().optional(),
  error: z.string().nullish(),
  credits_charged: z.number().int().min(0).max(2147483647).optional(),
  credits_used: z.number().int().min(0).max(2147483647).optional().catch(undefined),
  next_max_id: cursorValue.nullish(),
  cursor: cursorValue.nullish(),
  next_cursor: cursorValue.nullish(),
  next_page_id: cursorValue.nullish(),
  has_more: z.union([z.boolean(), z.literal(0), z.literal(1)]).optional(),
  has_next_page: z.boolean().optional(),
  items: z.array(z.unknown()).optional(),
  posts: z.array(z.unknown()).optional(),
  comments: z.array(z.unknown()).optional(),
  videos: z.array(z.unknown()).optional(),
})
const routes: Record<Exclude<Platform, 'tiktok' | 'tiktok_search'>, string> = {
  instagram: '/v2/instagram/user/posts',
  facebook_page: '/v1/facebook/profile/posts',
  facebook_group: '/v1/facebook/group/posts',
}
type Coverage = 'complete' | 'partial' | 'restricted' | 'unavailable' | 'credits_exhausted' | 'failed'
export type EvidenceItem = {
  external_id: string
  content: string
  search_text: string
  url: string | null
  published_at: string | null
  reactions: number | null
  comment_count: number | null
  shares: number | null
  views: number | null
}
export type CollectionResult = { coverage: Coverage; credits: number | null; items: EvidenceItem[]; cursor: string | null; retryAfter?: number }

export function safeLink(value: string | null | undefined) {
  if (!value || value.length > 2048) return null
  try {
    const url = new URL(value)
    const allowed = ['facebook.com', 'www.facebook.com', 'm.facebook.com', 'instagram.com', 'www.instagram.com', 'tiktok.com', 'www.tiktok.com', 'm.tiktok.com']
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !allowed.includes(url.hostname)) return null
    const link = new URL(url.origin)
    link.pathname = url.pathname
    if (url.hostname.endsWith('facebook.com') && ['/permalink.php','/story.php','/photo.php'].includes(url.pathname)) {
      for (const key of ['story_fbid','id','fbid','comment_id','reply_comment_id']) {
        const identifier = url.searchParams.get(key)
        if (identifier && /^[a-zA-Z0-9]{1,200}$/.test(identifier)) link.searchParams.set(key, identifier)
      }
      if (link.searchParams.size === 0) return null
    }
    return link.href
  } catch {
    return null
  }
}

export function normalizeEvidence(raw: unknown, { parentUrl, fallbackUrl }: { parentUrl?: string; fallbackUrl?: (id: string) => string } = {}): EvidenceItem | null {
  const parsed = posts.safeParse(raw)
  if (!parsed.success) return null
  const row = parsed.data
  const id = row.id ?? row.cid ?? row.post_id ?? row.aweme_id
  if (id == null || String(id).length > 200 || String(id).includes('\x00')) return null
  const content = Array.from((row.caption?.text ?? row.text ?? row.desc ?? '').replaceAll('\x00', '')).slice(0, 10000).join('')
  const epoch = row.taken_at ?? row.publishTime ?? row.create_time
  const published = row.parent_publication_time ?? row.created_at
  const timestamp = published ? Date.parse(published) : epoch != null ? epoch * 1000 : NaN
  return {
    external_id: String(id),
    content,
    search_text: normalizeSearch(content),
    url: !parentUrl && row.code ? 'https://www.instagram.com/p/' + row.code + '/' : safeLink(row.url ?? row.permalink) ?? safeLink(parentUrl ?? fallbackUrl?.(String(id))),
    published_at: Number.isFinite(timestamp) && Math.abs(timestamp) < 8.64e15 ? new Date(timestamp).toISOString() : null,
    reactions: metric(row.like_count ?? row.reactionCount ?? row.reaction_count ?? row.comment_like_count ?? row.digg_count),
    comment_count: metric(row.comment_count ?? row.commentCount),
    shares: metric(row.share_count ?? row.shareCount),
    views: metric(row.view_count ?? row.videoViewCount),
  }
}

function metric(value: number | null | undefined) {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : null
}

export function providerRetrySeconds(value: string | null) {
  if (!value) return 0
  const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - Date.now()) / 1000)
  return Number.isFinite(seconds) ? Math.min(3600, Math.max(0, seconds)) : 0
}

/** A refusal costs nothing, unless the answer names a price. Null means that nobody knows, and the database counts 1. */
export function requestCredits(price: number | null | undefined, ...codes: (number | undefined)[]) {
  return price ?? (codes.some(code => [401, 402, 403, 429].includes(code ?? 0)) ? 0 : null)
}

export function collectionDeadline(signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(20_000)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

export async function collectPage(platform: Platform, rawReference: string, key: string, request: typeof fetch = fetch,
  cursor: string | null = null, parentUrl?: string, signal?: AbortSignal): Promise<CollectionResult> {
  if (platform === 'tiktok' || platform === 'tiktok_search') throw new Error('TikTok sources use CreatorCrawl.')
  const reference = validateReference(platform, rawReference)
  const commentUrl = parentUrl ? safeLink(parentUrl) : null
  if (parentUrl && !commentUrl) throw new Error('Invalid post URL')
  const url = new URL(commentUrl ? platform === 'instagram' ? '/v2/instagram/post/comments' : '/v1/facebook/post/comments' : routes[platform], 'https://api.scrapecreators.com')
  const parameter = platform === 'instagram' ? 'handle' : platform === 'facebook_group' ? 'group_id' : 'url'
  if (commentUrl) {
    url.searchParams.set('url', commentUrl)
    if (platform !== 'instagram') url.searchParams.set('sort', 'all')
  } else url.searchParams.set(parameter, platform === 'facebook_page' ? 'https://www.facebook.com/' + reference : reference)
  if (cursor) url.searchParams.set(platform === 'instagram' && !commentUrl ? 'next_max_id' : 'cursor', cursor)
  const response = await request(url, { headers: { 'x-api-key': key }, signal: collectionDeadline(signal), redirect: 'error' })
  const payload = providerEnvelope.safeParse(await response.json().catch(() => undefined))
  const data = payload.data
  const codes = [response.status, data?.errorStatus]
  const empty = (coverage: Coverage): CollectionResult => ({ coverage, credits: requestCredits(data?.credits_charged, ...codes), items: [], cursor: null })
  if (codes.includes(402)) return empty('credits_exhausted')
  if (codes.includes(401) || codes.includes(403)) return empty('restricted')
  if (codes.includes(404)) return empty('unavailable')
  if (codes.includes(429)) return { ...empty('failed'), retryAfter: providerRetrySeconds(response.headers.get('Retry-After')) || 30 }
  if (!response.ok || !data || data.success === false || data.error) return empty('failed')
  const candidates = commentUrl ? data.comments : data.items ?? data.posts
  if (!candidates) return empty('failed')
  const items = [...new Map(candidates.slice(0, 100).flatMap((raw) => {
    const item = normalizeEvidence(raw, { parentUrl: commentUrl ?? undefined })
    return item ? [[item.external_id, item] as const] : []
  })).values()]
  // Nothing readable among the rows means that the provider changed its answers, not that the page has no posts.
  if (candidates.length && !items.length) return empty('failed')
  const continuation = platform === 'instagram' && !commentUrl ? data.next_max_id : data.cursor ?? data.next_cursor
  const more = continuation || data.next_page_id || data.has_more || data.has_next_page
  const next = continuation && continuation !== cursor && !continuation.includes('\x00') ? continuation : null
  return { cursor: next, coverage: more || items.length !== candidates.length ? 'partial' : 'complete', credits: data.credits_charged ?? null, items }
}
