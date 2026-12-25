import { portalWallTime } from '../../lib/portal-time.ts'
import { createHmac } from 'node:crypto'
import { get } from 'node:https'
import { promisify } from 'node:util'
import { brotliDecompress, gunzip } from 'node:zlib'
import { z } from 'zod'
import type { MetaConfig } from './oauth.ts'

export type GraphFailure = 'expired' | 'access' | 'issuer' | 'mismatch' | 'rate' | 'unavailable'

export class MetaGraphError extends Error {
  readonly reason: GraphFailure
  readonly code?: number
  constructor(reason: GraphFailure, code?: number) {
    super(`Meta Graph request failed (${reason})`)
    this.reason = reason
    this.code = code
  }
}

const graphError = z.object({ error: z.object({ code: z.number(), error_subcode: z.number().optional(), message: z.string().optional() }) })
export const metaUserToken = z.string().trim().min(8).max(8192).regex(/^[\x21-\x7e]+$/)
export const metaPageId = z.string().trim().regex(/^\d{1,32}$/)
const engagementCount = z.number().int().nonnegative()

type GraphTransport = (url: URL, init: RequestInit) => Promise<Pick<Response,'ok' | 'status' | 'json'>>
type GraphConfig = {version:string; appSecret?:string; proofOnDemand?:boolean}

const expandBrotli = promisify(brotliDecompress)
const expandGzip = promisify(gunzip)
const maxOutputLength = 3_000_000

export async function decodeGraphBody(body:Buffer, encoding = 'identity') {
  if (encoding === 'br') body = await expandBrotli(body, { maxOutputLength })
  else if (encoding === 'gzip') body = await expandGzip(body, { maxOutputLength })
  else if (encoding !== 'identity') throw new MetaGraphError('unavailable')
  return JSON.parse(body.toString('utf8'))
}

// The OAuth endpoint uses query parameters for secrets. Use Node's transport so
// Next's enhanced fetch does not attach the token-exchange URL to its traces.
export const requestGraph: GraphTransport = (url, init) => new Promise((resolve, reject) => {
  const request = get(url, {
    headers: Object.fromEntries(new Headers(init.headers)), signal: init.signal ?? undefined,
  }, response => {
    const chunks: Buffer[] = []
    let size = 0
    response.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > maxOutputLength) response.destroy(new MetaGraphError('unavailable'))
      else chunks.push(chunk)
    })
    response.once('error', reject)
    response.once('end', () => {
      const status = response.statusCode ?? 503
      resolve({
        status, ok: status >= 200 && status < 300,
        json: () => decodeGraphBody(Buffer.concat(chunks), response.headers['content-encoding']),
      })
    })
  })
  request.once('error', reject)
})

export async function graphGet<T>(config: GraphConfig, path: string, query: Record<string, string>,
  schema: z.ZodType<T>, request: GraphTransport, token?: string, deadline?: AbortSignal): Promise<T> {
  const url = new URL(`https://graph.facebook.com/${config.version}/${path}`)
  url.search = new URLSearchParams(query).toString()
  const headers = new Headers({ Accept: 'application/json', 'Accept-Encoding': 'br, gzip' })
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (token && config.appSecret && !config.proofOnDemand) {
    url.searchParams.set('appsecret_proof', createHmac('sha256', config.appSecret).update(token).digest('hex'))
  }
  let response: Pick<Response,'ok' | 'status' | 'json'>
  let body: unknown
  try {
    const timeout = AbortSignal.timeout(8000)
    const signal = deadline ? AbortSignal.any([deadline, timeout]) : timeout
    signal.throwIfAborted()
    response = await request(url, { headers, signal, cache: 'no-store', redirect: 'error' })
  } catch {
    throw new MetaGraphError('unavailable')
  }
  if (response.status === 429) throw new MetaGraphError('rate')
  try {
    body = await response.json()
  } catch {
    throw new MetaGraphError('unavailable')
  }
  const problem = graphError.safeParse(body)
  if (!response.ok || problem.success) {
    const graphIssue = problem.data?.error
    const code = graphIssue?.code
    const message = graphIssue?.message ?? ''
    if (/appsecret[_ ]proof|app secret proof/i.test(message)) {
      if (token && config.appSecret && config.proofOnDemand) {
        return graphGet({...config,proofOnDemand:false},path,query,schema,request,token,deadline)
      }
      throw new MetaGraphError('issuer')
    }
    if (/token.+(?:different app|does not belong to (?:this |the )?application)/i.test(message)) throw new MetaGraphError('issuer')
    if (code === 190 || code === 2500 || response.status === 401) throw new MetaGraphError('expired')
    if ([4, 17, 32, 613, 80001, 80002].some(rateCode => rateCode === code)) throw new MetaGraphError('rate')
    if (response.status === 403 || code === 10 || code === 200 || code === 283 || (code === 100 && graphIssue?.error_subcode === 33)) {
      throw new MetaGraphError('access')
    }
    throw new MetaGraphError('unavailable',code)
  }
  const decoded = schema.safeParse(body)
  if (!decoded.success) throw new MetaGraphError('unavailable')
  return decoded.data
}

const tokenResponse = z.object({ access_token: metaUserToken, expires_in: engagementCount.optional() })

export async function exchangeMetaCode(config: MetaConfig, code: string, request = requestGraph, now = Date.now()) {
  const app = { client_id: config.appId, client_secret: config.appSecret }
  const short = await graphGet(config, 'oauth/access_token', {
    ...app, redirect_uri: config.callback, code,
  }, tokenResponse, request)
  return exchangeMetaUserToken(config, short.access_token, request, now)
}

export async function exchangeMetaUserToken(config: MetaConfig, token: string, request = requestGraph, now = Date.now()) {
  const long = await graphGet(config, 'oauth/access_token', {
    client_id: config.appId, client_secret: config.appSecret, grant_type: 'fb_exchange_token', fb_exchange_token: token,
  }, tokenResponse, request)
  const seconds = long.expires_in ?? 60 * 24 * 60 * 60
  return {
    token: long.access_token,
    expiresAt: seconds === 0 ? null : new Date(now + Math.min(seconds, 60 * 24 * 60 * 60) * 1000).toISOString(),
  }
}

const reportedCount = engagementCount.nullish().catch(undefined)
const instagramAccount = z.object({
  id: metaPageId,
  username: z.string().max(240).nullish(),
  followers_count: reportedCount,
  media_count: reportedCount,
})
const pageIdentity = z.object({ id:metaPageId,name:z.string().trim().min(1).max(240) })
const publishedPosts = z.object({ data:z.array(z.unknown()) })

export async function verifyMetaPageToken(config: GraphConfig, pageId: string, token: string, request = requestGraph) {
  const page = await graphGet(config,'me',{fields:'id,name'},pageIdentity,request,token)
  if (page.id!==metaPageId.parse(pageId)) throw new MetaGraphError('mismatch')
  await graphGet(config,`${page.id}/published_posts`,{ fields:'id', limit:'1' },publishedPosts,request,token)
  return page
}
const managedPage = z.object({
  id: metaPageId,
  name: z.string().trim().min(1).max(240),
  access_token: metaUserToken.nullish().catch(undefined),
  followers_count: reportedCount,
  instagram_business_account: instagramAccount.nullish().catch(undefined),
})
const accountsResponse = z.object({
  data: z.array(z.unknown()),
  paging: z.object({
    next: z.string().optional(),
    cursors: z.object({ after: z.string().min(1).max(2048).optional() }).optional(),
  }).optional(),
})

export const metaAdAccountId = z.string().trim().regex(/^(?:act_)?\d{1,32}$/).transform(value=>value.replace(/^act_/,''))
const adAccount = z.object({
  id: metaAdAccountId,
  name: z.string().trim().max(240).nullish().catch(undefined),
  currency: z.string().regex(/^[A-Z]{3}$/).nullish().catch(undefined),
})
const permissionsResponse = z.object({
  data: z.array(z.object({ permission: z.string(), status: z.string() })),
  paging: z.object({ next: z.string().optional() }).optional(),
})
const reportCount = z.union([engagementCount, z.string().regex(/^\d{1,18}$/).transform(Number)])
  .refine(Number.isSafeInteger).nullish().catch(undefined)
const reportSpend = z.string().regex(/^\d{1,18}(?:\.\d{1,8})?$/).nullish().catch(undefined)
const adReport = z.object({
  account_currency: z.string().regex(/^[A-Z]{3}$/).nullish().catch(undefined),
  spend: reportSpend,
  impressions: reportCount,
  clicks: reportCount,
  date_start: z.iso.date().nullish().catch(undefined),
  date_stop: z.iso.date().nullish().catch(undefined),
})
const adReports = z.object({ data: z.array(adReport) })
const adCampaign = z.object({
  id:metaPageId,name:z.string().trim().min(1),objective:z.string().nullish(),
  effective_status:z.string(),start_time:z.string().nullish(),stop_time:z.string().nullish(),
})
function campaignDate(value?: string | null) {
  if (!value) return null
  if (/(?:Z|[+-]\d{2}:?\d{2})$/.test(value) && Number.isFinite(Date.parse(value))) return portalWallTime(value).day
  return z.iso.date().safeParse(value.slice(0,10)).data ?? null
}

export async function listMetaCampaigns(config: GraphConfig, accountId: string, token: string, request = requestGraph) {
  const account = metaAdAccountId.parse(accountId)
  const unique = new Map<string,z.infer<typeof adCampaign>>()
  let after: string | undefined
  for (let batch=0;batch<2;batch++) {
    const result = await graphGet(config,`act_${account}/campaigns`,{
      fields:'id,name,objective,effective_status,start_time,stop_time',limit:'100',...(after?{after}:{}),
    },accountsResponse,request,token)
    for (const raw of result.data.slice(0,100)) {
      const row = adCampaign.safeParse(raw)
      if (row.success) unique.set(row.data.id,row.data)
    }
    const next = result.paging?.next ? result.paging.cursors?.after : undefined
    if (!next || next===after) { after=undefined; break }
    after=next
  }
  const today = portalWallTime(new Date()).day
  const rows = [...unique.values()].map(row=>{
    const starts_on = campaignDate(row.start_time)
    const end = campaignDate(row.stop_time)
    const ends_on = !starts_on || !end || end>=starts_on ? end : null
    const status = ['ARCHIVED','DELETED'].includes(row.effective_status) ? 'archived'
      : row.effective_status==='PAUSED' || (ends_on && ends_on<today) ? 'finished'
        : row.effective_status==='ACTIVE' && (!starts_on || starts_on<=today) ? 'active' : 'planned'
    return {external_id:row.id,name:[...row.name].slice(0,100).join(''),objective:(row.objective ?? '').slice(0,1000),
      starts_on,ends_on,status}
  })
  return {rows,truncated:!!after}
}

async function readAccountEdge<T extends { id: string }>(config: GraphConfig, path: string, fields: string,
  schema: z.ZodType<T>, token: string, request: GraphTransport, deadline?: AbortSignal) {
  const accounts = new Map<string, T>()
  const cursors = new Set<string>()
  let after: string | undefined
  let limited = false
  let failure: GraphFailure | null = null
  for (let batch = 0; batch < 10; batch++) {
    let result
    try {
      result = await graphGet(config, path, { fields, limit: '100', ...(after ? { after } : {}) }, accountsResponse, request, token, deadline)
    } catch (error) {
      failure = error instanceof MetaGraphError ? error.reason : 'unavailable'
      break
    }
    for (const item of result.data) {
      const row = schema.safeParse(item)
      if (row.success) accounts.set(row.data.id, row.data)
      else limited = true
    }
    if (!result.paging?.next) break
    const next = result.paging.cursors?.after
    if (!next || cursors.has(next) || batch === 9) {
      limited = true
      break
    }
    cursors.add(next)
    after = next
  }
  return { rows: [...accounts.values()], limited, failure }
}

function retryWithoutOptionalFields(result: {rows: unknown[]; failure: GraphFailure | null}) {
  return result.rows.length === 0 && (result.failure === 'access' || result.failure === 'unavailable')
}

const pageFields = 'id,name,access_token'
const pageInstagramFields = pageFields + ',instagram_business_account{id,username}'

export async function listManagedPages(config: MetaConfig, token: string, request = requestGraph) {
  let result = await readAccountEdge(config, 'me/accounts', pageInstagramFields, managedPage, token, request)
  if (retryWithoutOptionalFields(result)) {
    result = await readAccountEdge(config, 'me/accounts', pageFields, managedPage, token, request)
  }
  if (result.failure && !result.rows.length) throw new MetaGraphError(result.failure)
  return result.rows.flatMap(page => page.access_token ? [{
    id: page.id, name: page.name, token: page.access_token, instagram: page.instagram_business_account ?? undefined,
  }] : [])
}

export async function listMetaAccounts(config: MetaConfig, token: string, request = requestGraph) {
  const deadline = AbortSignal.timeout(10_000)
  const facebookPages = (fields: string) => readAccountEdge(config, 'me/accounts', fields, managedPage, token, request, deadline)
  const [pageResult, adResult, grantsResult] = await Promise.all([
    facebookPages(pageFields + ',followers_count,instagram_business_account{id,username,followers_count,media_count}'),
    readAccountEdge(config, 'me/adaccounts', 'id,name,currency', adAccount, token, request, deadline),
    graphGet(config, 'me/permissions', { limit: '100' }, permissionsResponse, request, token, deadline).catch(() => null),
  ])
  let pages = pageResult
  if (retryWithoutOptionalFields(pages)) {
    pages = await facebookPages(pageInstagramFields)
    if (retryWithoutOptionalFields(pages)) {
      pages = await facebookPages(pageFields + ',followers_count')
    }
    if (retryWithoutOptionalFields(pages)) {
      pages = await facebookPages(pageFields)
    }
  }
  const granted = grantsResult && !grantsResult.paging?.next
    ? new Set(grantsResult.data.filter(row => row.status === 'granted').map(row => row.permission)) : null
  return {
    pages: {
      ...pages, rows: pages.rows.map(page => ({
        id: page.id, name: page.name, followers: page.followers_count ?? null, selectable: !!page.access_token,
        instagram: page.instagram_business_account ?? null,
      })),
  },
    ads: adResult,
    grants: granted && {
      pages: granted.has('pages_show_list'), instagram: granted.has('instagram_basic'), business: granted.has('business_management'),
      ads: granted.has('ads_read') || granted.has('ads_management'),
    },
  }
}

export async function readMetaAdReport(config: MetaConfig, id: string, token: string, request = requestGraph): Promise<z.infer<typeof adReport> | null> {
  const account = metaAdAccountId.parse(id)
  const result = await graphGet(config, `act_${account}/insights`, {
    fields: 'spend,impressions,clicks,account_currency,date_start,date_stop',
    level: 'account', date_preset: 'last_30d', limit: '1',
  }, adReports, request, token)
  return result.data[0] ?? null
}

const commentSource = z.object({
  id: z.string().min(1).max(120),
  from: z.object({
    id: z.string().optional(),
    name: z.string().optional(),
    username: z.string().optional(),
  }).nullish(),
})
const facebookComment = commentSource.extend({ created_time: z.string(), message: z.string() })
const instagramComment = commentSource.extend({
  timestamp: z.string(), text: z.string(), username: z.string().optional(),
})
const commentFeed = z.object({
  data: z.array(z.object({
    permalink_url: z.string().optional(),
    permalink: z.string().optional(),
    comments: z.object({ data: z.array(z.unknown()) }).optional(),
  })),
})
const facebookMetrics = z.object({ followers_count: reportedCount })
const instagramMetrics = z.object({ followers_count: reportedCount, media_count: reportedCount })

export function metaPostUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048) return null
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port
      && ['facebook.com', 'www.facebook.com', 'm.facebook.com', 'instagram.com', 'www.instagram.com'].includes(url.hostname)) {
      url.hash = ''
      return url.href.length <= 2048 ? url.href : null
    }
  } catch {
    return null
  }
  return null
}

export const portfolioComments = z.array(z.object({
  id: z.string(), platform: z.enum(['Facebook','Instagram']),
  text: z.string(), author: z.string().nullable(), at: z.iso.datetime(), url: z.string().nullable(),
}))
type PortfolioComment = z.infer<typeof portfolioComments>[number]

function recentComments(feed: z.infer<typeof commentFeed>, platform: PortfolioComment['platform'], owner: string, username?: string) {
  const comments = new Map<string, PortfolioComment>()
  for (const post of feed.data) {
    for (const item of post.comments?.data ?? []) {
      const fb = platform === 'Facebook' ? facebookComment.safeParse(item).data : undefined
      const ig = platform === 'Instagram' ? instagramComment.safeParse(item).data : undefined
      const authorId = fb?.from?.id ?? ig?.from?.id
      const author = fb?.from?.name ?? ig?.from?.username ?? ig?.username
      const text = (fb?.message ?? ig?.text)?.trim().slice(0, 1800)
      const at = Date.parse(fb?.created_time ?? ig?.timestamp ?? '')
      const id = fb?.id ?? ig?.id
      if (!id || !text || !Number.isFinite(at) || authorId === owner
        || (username && author?.toLowerCase() === username.toLowerCase())) continue
      comments.set(id, {
        id, platform, text, author: author?.trim().slice(0, 120) || null,
        at: new Date(at).toISOString(), url: metaPostUrl(post.permalink_url ?? post.permalink),
      })
    }
  }
  return Array.from(comments.values()).sort((left,right) => right.at.localeCompare(left.at)).slice(0, 25)
}

export async function fetchMetaPortfolio(config: GraphConfig, credentials: {
  pageId: string; pageToken: string; userToken: string | null; instagramId: string | null; instagramName: string | null
}, request = requestGraph) {
  const page = metaPageId.parse(credentials.pageId)
  const instagram = credentials.instagramId && metaPageId.parse(credentials.instagramId)
  const user = credentials.userToken
  const results = await Promise.allSettled([
    graphGet(config, page, { fields: 'followers_count' }, facebookMetrics, request, credentials.pageToken),
    graphGet(config, `${page}/published_posts`, {
      fields: 'permalink_url,comments.filter(toplevel).order(reverse_chronological).limit(12){id,message,created_time,from}',
      limit: '12',
    }, commentFeed, request, credentials.pageToken),
    instagram && user ? graphGet(config, instagram, { fields: 'followers_count,media_count' }, instagramMetrics, request, user) : null,
    instagram && user ? graphGet(config, `${instagram}/media`, {
      fields: 'permalink,comments.limit(12){id,text,timestamp,from,username}',
      limit: '12',
    }, commentFeed, request, user) : null,
  ])
  const [fbMetrics,fbFeed,igMetrics,igFeed] = results
  const fbFollowers = fbMetrics.status === 'fulfilled' ? fbMetrics.value.followers_count ?? null : null
  const igFollowers = igMetrics.status === 'fulfilled' ? igMetrics.value?.followers_count ?? null : null
  const igMedia = igMetrics.status === 'fulfilled' ? igMetrics.value?.media_count ?? null : null
  const reasons = results.flatMap(result => result.status === 'rejected'
    ? [result.reason instanceof MetaGraphError ? result.reason.reason : 'unavailable'] : [])
  if (instagram && !user) reasons.push('expired')
  if ((fbMetrics.status === 'fulfilled' && fbFollowers === null)
    || (instagram && user && igMetrics.status === 'fulfilled' && (igFollowers === null || igMedia === null))) {
    reasons.push('unavailable')
  }
  const successes = fbFollowers !== null || igFollowers !== null || igMedia !== null
    || fbFeed.status === 'fulfilled' || (igFeed.status === 'fulfilled' && igFeed.value !== null)
  const status = reasons.length === 0 ? 'current' : successes ? 'partial'
    : reasons.includes('expired') || reasons.includes('access') || reasons.includes('issuer') ? 'access'
    : reasons.includes('rate') ? 'rate' : 'unavailable'
  return {
    status,
    fbFollowers, igFollowers, igMedia,
    facebook: fbFeed.status === 'fulfilled' ? recentComments(fbFeed.value, 'Facebook', page) : null,
    instagram: igFeed.status === 'fulfilled' && igFeed.value && instagram
      ? recentComments(igFeed.value, 'Instagram', instagram, credentials.instagramName ?? undefined) : null,
  }
}
