import 'server-only'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import type { GoogleDateRange, GoogleDimension, GoogleGrain, GoogleResource, GoogleSource, GoogleTagItem, GoogleTagVersion } from './contracts.ts'
import { GoogleError, type GoogleConfig } from './oauth.ts'
import { emptyMetrics, isGoogleDate, type StoredMetrics } from './report-math.ts'

type GoogleConnection = { config: GoogleConfig; token: string; signal?: AbortSignal }
type ProviderRow = { grain: GoogleGrain; dimensions: GoogleDimension[]; metrics: StoredMetrics }
type ProviderDay = { rows: ProviderRow[]; detailLimited: boolean }
type SnapshotItem = GoogleTagItem & { fingerprint: string }
type ProviderTagVersion = Omit<GoogleTagVersion, 'items'> & { items: SnapshotItem[] }
type ProviderTagSnapshot = { live: ProviderTagVersion | null; latestSaved: ProviderTagVersion | null }

const adsId = /^\d{10}$/
const formattedAdsId = /^\d{3}-\d{3}-\d{4}$/
const gaId = /^(?:properties\/)?(\d{1,20})$/
const gtmPath = /^accounts\/\d{1,20}\/containers\/\d{1,20}$/
const gtmPublicId = /^GTM-[A-Z0-9]{1,32}$/i
const gtmConsolePath = /^\/(?:container\/)?(accounts\/\d{1,20}\/containers\/\d{1,20})(?:\/|$)/
const domain = /^sc-domain:(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]{2,63}$/i
const isoCurrency = z.string().regex(/^[A-Z]{3}$/)
const dateZone = z.string().min(1).max(100).refine(value => {
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return true } catch { return false }
})
const rawNumber = z.union([z.number(), z.string().regex(/^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i)]).transform(Number).pipe(z.number())
const name = z.string().min(1).max(2048)
const next = z.string().optional()
const searchBase = 'https://www.googleapis.com/webmasters/v3'
const gtmBase = 'https://tagmanager.googleapis.com/tagmanager/v2'

export function normalizeGoogleManager(value: string | null | undefined) {
  const id = value?.trim()
  if (!id) return null
  if (adsId.test(id)) return id
  if (formattedAdsId.test(id)) return id.replaceAll('-', '')
  throw new GoogleError('invalid')
}

function parseResourceUrl(value: string) {
  try { return new URL(value) } catch { return null }
}

export function googleResourceId(source: GoogleSource, input: string) {
  const value = input.trim()
  if (!value || value.length > 2048) throw new GoogleError('invalid')
  if (source === 'ads') {
    const id = normalizeGoogleManager(value)
    if (id) return id
  } else if (source === 'ga4') {
    const id = gaId.exec(value)?.[1]
    if (id) return id
  } else if (source === 'tag_manager') {
    if (gtmPath.test(value)) return value
    if (gtmPublicId.test(value)) return value.toUpperCase()
    const url = parseResourceUrl(value)
    if (url?.protocol === 'https:' && url.origin === 'https://tagmanager.google.com' && !url.username && !url.password) {
      const path = gtmConsolePath.exec(url.hash.slice(1))?.[1] ?? gtmConsolePath.exec(url.pathname)?.[1]
      if (path) return path
    }
  } else {
    if (domain.test(value)) return value.toLowerCase()
    if (/^https?:\/\/[^/]/i.test(value) && !/[\s\\]/.test(value)) {
      const url = parseResourceUrl(value)
      if (url && !url.username && !url.password && !url.hash && !url.search) return value
    }
  }
  throw new GoogleError('invalid')
}

function retryAfter(response: Response) {
  const raw = response.headers.get('Retry-After')
  if (!raw) return undefined
  const seconds = /^\d+$/.test(raw) ? Number(raw) : (Date.parse(raw) - Date.now()) / 1000
  return Number.isFinite(seconds) ? Math.max(0, Math.ceil(seconds)) : undefined
}

async function googleRequest<T>(connection: GoogleConnection, url: string, schema: z.ZodType<T>,
  body?: object, extraHeaders?: HeadersInit, allow404 = false): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const signal = AbortSignal.any([AbortSignal.timeout(9000), ...(connection.signal ? [connection.signal] : [])])
    const headers = new Headers(extraHeaders)
    headers.set('Authorization', `Bearer ${connection.token}`)
    if (body) headers.set('Content-Type', 'application/json')
    let response: Response
    try {
      response = await fetch(url, {
        method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
        headers, redirect: 'error', cache: 'no-store', signal,
      })
    } catch {
      if (attempt === 0 && !connection.signal?.aborted) continue
      throw new GoogleError('unavailable')
    }
    const raw: unknown = await response.json().catch(() => null)
    if (response.ok || (allow404 && response.status === 404)) {
      const parsed = schema.safeParse(response.ok ? raw : null)
      if (!parsed.success) throw new GoogleError('failed')
      return parsed.data
    }
    const errorStatus = z.object({ error: z.object({
      status: z.string().optional(),
      errors: z.array(z.object({ reason: z.string().optional() })).optional(),
      details: z.array(z.object({
        reason: z.string().optional(),
        errors: z.array(z.object({ errorCode: z.record(z.string(), z.string()).optional() })).optional(),
      })).optional(),
    }) }).safeParse(raw).data?.error
    const reasons = new Set([
      ...errorStatus?.errors?.map(item => item.reason) ?? [],
      ...errorStatus?.details?.flatMap(detail => [
        detail.reason, ...detail.errors?.flatMap(item => Object.values(item.errorCode ?? {})) ?? [],
      ]) ?? [],
    ])
    const quota = response.status === 429 || errorStatus?.status === 'RESOURCE_EXHAUSTED' ||
      ['quotaExceeded', 'rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded'].some(reason => reasons.has(reason))
    const wait = retryAfter(response)
    if (quota || response.status >= 500) {
      if (attempt === 0 && (wait ?? 0) <= 4) {
        await delay((wait ?? 1) * 1000 + Math.random() * 250, undefined, { signal: connection.signal })
        continue
      }
      throw new GoogleError(quota ? 'rate' : 'unavailable', wait)
    }
    if (reasons.has('SERVICE_DISABLED') || reasons.has('accessNotConfigured')) throw new GoogleError('apiDisabled')
    if (reasons.has('ACCESS_TOKEN_SCOPE_INSUFFICIENT')) throw new GoogleError('scope')
    if (response.status === 401 || errorStatus?.status === 'UNAUTHENTICATED') throw new GoogleError('authExpired')
    if (url.startsWith('https://googleads.googleapis.com/')) {
      if (reasons.has('CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION')
        || (Number(connection.config.adsVersion.slice(1)) <= 24 && reasons.has('ACTION_NOT_PERMITTED'))) {
        throw new GoogleError('adsProduction')
      }
      if (['CUSTOMER_NOT_FOUND','CUSTOMER_NOT_ENABLED','USER_PERMISSION_DENIED',
        'INVALID_LOGIN_CUSTOMER_ID_SERVING_CUSTOMER_ID_COMBINATION'].some(reason => reasons.has(reason))) {
        throw new GoogleError('adsCustomer')
      }
    }
    if (response.status === 404) throw new GoogleError('resourceMissing')
    if (response.status === 403) throw new GoogleError('permission')
    throw new GoogleError('failed')
  }
}

async function tokenPages<T>(get: (pageToken?: string) => Promise<{ rows: T[]; next?: string }>, cap: number) {
  const rows: T[] = []
  const seen = new Set<string>()
  let token: string | undefined
  for (let page = 0; page < cap; page++) {
    const response = await get(token)
    rows.push(...response.rows)
    token = response.next || undefined
    if (!token) return { rows, limited: false }
    if (seen.has(token)) throw new GoogleError('failed')
    seen.add(token)
  }
  return { rows, limited: true }
}

async function offsetPages<T>(get: (offset: number, limit: number) => Promise<{ rows: T[]; count?: number }>, size: number, cap: number) {
  const rows: T[] = []
  for (let page = 0; page < cap; page++) {
    const response = await get(rows.length, size)
    rows.push(...response.rows)
    if (response.count !== undefined ? rows.length >= response.count : response.rows.length < size) return { rows, limited: false }
    if (!response.rows.length) throw new GoogleError('failed')
  }
  return { rows, limited: true }
}

function providerPage(path: string, token: string | undefined, pageSize?: number) {
  const url = new URL(path)
  if (token) url.searchParams.set('pageToken', token)
  if (pageSize) url.searchParams.set('pageSize', String(pageSize))
  return url.href
}

function adsSearch<T>(connection: GoogleConnection, customer: string, manager: string | null, query: string, row: z.ZodType<T>, pageCap = 3) {
  if (!adsId.test(customer) || (manager && !adsId.test(manager))) throw new GoogleError('invalid')
  const base = `https://googleads.googleapis.com/${connection.config.adsVersion}`
  return tokenPages(async pageToken => {
    const result = await googleRequest(connection, `${base}/customers/${customer}/googleAds:search`,
      z.object({ results: z.array(row).default([]), nextPageToken: next }),
      { query, ...(pageToken ? { pageToken } : {}) }, manager ? { 'login-customer-id': manager } : undefined)
    return { rows: result.results, next: result.nextPageToken }
  }, pageCap)
}

const adsCustomer = z.object({
  id: z.string().regex(adsId),
  descriptiveName: z.string().optional(),
  timeZone: dateZone,
  currencyCode: isoCurrency,
  manager: z.boolean().default(false),
})

function adResource(customer: z.infer<typeof adsCustomer>, managerId: string | null): GoogleResource {
  return { id: customer.id, name: customer.descriptiveName || customer.id, timezone: customer.timeZone,
    currency: customer.currencyCode, managerId }
}

const gaProperty = z.object({ name: z.string().regex(/^properties\/\d+$/), displayName: name, timeZone: dateZone, currencyCode: isoCurrency })
const scSite = z.object({ siteUrl: name, permissionLevel: z.string() })
const gtmContainer = z.object({ path: z.string().regex(gtmPath), name })
const gaAdmin = 'https://analyticsadmin.googleapis.com/v1beta'

async function searchSites(connection: GoogleConnection) {
  const result = await googleRequest(connection, `${searchBase}/sites`, z.object({ siteEntry: z.array(scSite).default([]) }))
  return result.siteEntry.filter(site => ['siteOwner', 'siteFullUser', 'siteRestrictedUser'].includes(site.permissionLevel))
}

export async function verifyGoogleResource(connection: GoogleConnection, source: GoogleSource, input: string, managerId: string | null): Promise<GoogleResource> {
  const id = googleResourceId(source, input)
  if (source === 'ads') {
    const result = await adsSearch(connection, id, managerId,
      'SELECT customer.id, customer.descriptive_name, customer.time_zone, customer.currency_code, customer.manager FROM customer',
      z.object({ customer: adsCustomer }), 1)
    const customer = result.rows[0]?.customer
    if (!customer) throw new GoogleError('adsCustomer')
    if (customer.manager) throw new GoogleError('adsManager')
    return adResource(customer, managerId)
  }
  if (source === 'ga4') {
    const property = await googleRequest(connection, `${gaAdmin}/properties/${id}`, gaProperty)
    return { id, name: property.displayName, timezone: property.timeZone, currency: property.currencyCode, managerId: null }
  }
  if (source === 'tag_manager') {
    const path = gtmPublicId.test(id) ? `accounts/containers:lookup?tagId=${id}` : id
    const container = await googleRequest(connection, `${gtmBase}/${path}`, gtmContainer)
    return { id: container.path, name: container.name, timezone: null, currency: null, managerId: null }
  }
  const site = (await searchSites(connection)).find(item => item.siteUrl === id || item.siteUrl === parseResourceUrl(id)?.href)
  if (!site) throw new GoogleError('resourceMissing')
  return { id: site.siteUrl, name: site.siteUrl, timezone: 'America/Los_Angeles', currency: null, managerId: null }
}

export async function listGoogleResources(connection: GoogleConnection, source: GoogleSource, managerId: string | null): Promise<GoogleResource[]> {
  const basic = (id: string, displayName: string): GoogleResource => ({
    id, name: displayName, timezone: null, currency: null, managerId,
  })
  if (source === 'ads') {
    if (managerId) {
      const results = await adsSearch(connection, managerId, managerId,
        "SELECT customer_client.id, customer_client.descriptive_name, customer_client.time_zone, customer_client.currency_code, customer_client.manager FROM customer_client WHERE customer_client.manager = FALSE AND customer_client.status = 'ENABLED' LIMIT 200",
        z.object({ customerClient: adsCustomer }), 1)
      return results.rows.map(row => adResource(row.customerClient, managerId))
    }
    const accountList = await googleRequest(connection,
      `https://googleads.googleapis.com/${connection.config.adsVersion}/customers:listAccessibleCustomers`,
      z.object({ resourceNames: z.array(z.string().regex(/^customers\/\d{10}$/)).default([]) }))
    // listAccessibleCustomers returns direct logins only. Resolve manager logins to
    // their enabled clients and keep the login ID required for reporting.
    const logins = accountList.resourceNames.map(resource => resource.split('/')[1])
    const clients = new Map<string, GoogleResource>()
    const results = await Promise.allSettled(logins.slice(0, 8).map(login => listGoogleResources(connection, 'ads', login)))
    for (const result of results) {
      if (result.status !== 'fulfilled') continue
      for (const client of result.value) {
        if (!clients.has(client.id)) clients.set(client.id, { ...client, managerId: logins.includes(client.id) ? null : client.managerId })
      }
    }
    if (results.length && results.every(result => result.status === 'rejected')) throw results[0].reason
    for (const id of logins.slice(8)) if (!clients.has(id)) clients.set(id, basic(id, id))
    return [...clients.values()].slice(0, 200)
  }
  if (source === 'search_console') {
    return (await searchSites(connection)).slice(0, 200).map(site => ({ ...basic(site.siteUrl, site.siteUrl), timezone: 'America/Los_Angeles' }))
  }
  if (source === 'ga4') {
    const summaries = await tokenPages(async token => {
      const result = await googleRequest(connection, providerPage(`${gaAdmin}/accountSummaries`, token, 100),
        z.object({ accountSummaries: z.array(z.object({
          propertySummaries: z.array(z.object({ property: z.string().regex(/^properties\/\d+$/), displayName: name })).default([]),
        })).default([]), nextPageToken: next }))
      return { rows: result.accountSummaries.flatMap(account => account.propertySummaries), next: result.nextPageToken }
    }, 3)
    return summaries.rows.slice(0, 200).map(property => basic(property.property.split('/')[1], property.displayName))
  }
  const accounts = await tokenPages(async token => {
    const result = await googleRequest(connection, providerPage(`${gtmBase}/accounts`, token),
      z.object({ account: z.array(z.object({ path: z.string().regex(/^accounts\/\d+$/) })).default([]), nextPageToken: next }))
    return { rows: result.account, next: result.nextPageToken }
  }, 2)
  const containers: GoogleResource[] = []
  for (const account of accounts.rows.slice(0, 8)) {
    const result = await tokenPages(async token => {
      const page = await googleRequest(connection, providerPage(`${gtmBase}/${account.path}/containers`, token),
        z.object({ container: z.array(gtmContainer).default([]), nextPageToken: next }))
      return { rows: page.container, next: page.nextPageToken }
    }, 2)
    containers.push(...result.rows.map(item => basic(item.path, item.name)))
    if (containers.length >= 200) break
  }
  return containers.slice(0, 200)
}

const adsMetrics = z.object({
  costMicros: rawNumber.default(0), impressions: rawNumber.default(0),
  clicks: rawNumber.default(0), conversions: rawNumber.default(0),
})
const adsDimension = z.object({ id: z.string().regex(/^\d+$/), name })
const adsMetricFields = 'metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions'
function adMetrics(value: z.infer<typeof adsMetrics>): StoredMetrics {
  return { spend: value.costMicros / 1_000_000, impressions: value.impressions, clicks: value.clicks, conversions: value.conversions }
}
const dim = (key: string, id: string, label = id): GoogleDimension => ({ key, id, label })
const total = (metrics: StoredMetrics): ProviderRow => ({ grain: 'total', dimensions: [], metrics })

async function adsDay(connection: GoogleConnection, resource: GoogleResource, day: string): Promise<ProviderDay> {
  const get = <T,>(fields: string, resourceName: string, rowSchema: z.ZodType<T>, cap?: number) =>
    adsSearch(connection, resource.id, resource.managerId,
      `SELECT ${fields ? fields + ', ' : ''}${adsMetricFields} FROM ${resourceName} WHERE segments.date = '${day}'`, rowSchema, cap)
  const [customer, campaigns, groups] = await Promise.all([
    get('', 'customer', z.object({ metrics: adsMetrics.default({ costMicros: 0, impressions: 0, clicks: 0, conversions: 0 }) }), 1),
    get('campaign.id, campaign.name', 'campaign', z.object({ campaign: adsDimension, metrics: adsMetrics })),
    get('campaign.id, campaign.name, ad_group.id, ad_group.name', 'ad_group',
      z.object({ campaign: adsDimension, adGroup: adsDimension, metrics: adsMetrics })),
  ])
  return { detailLimited: campaigns.limited || groups.limited, rows: [
    total(customer.rows[0] ? adMetrics(customer.rows[0].metrics) : emptyMetrics.ads),
    ...campaigns.rows.map(row => ({ grain: 'campaign' as const, dimensions: [dim('campaign', row.campaign.id, row.campaign.name)], metrics: adMetrics(row.metrics) })),
    ...groups.rows.map(row => ({ grain: 'ad_group' as const, dimensions: [dim('campaign', row.campaign.id, row.campaign.name),
      dim('adGroup', row.adGroup.id, row.adGroup.name)], metrics: adMetrics(row.metrics) })),
  ] }
}

const gaMetricNames = ['totalUsers', 'sessions', 'engagedSessions', 'keyEvents']
const gaDimensions = ['sessionDefaultChannelGroup', 'sessionCampaignName', 'landingPage']
const gaDimensionLabels = ['channel', 'campaign', 'landingPage']
const gaRow = z.object({
  dimensionValues: z.array(z.object({ value: z.string().max(4096).default('') })).default([]),
  metricValues: z.array(z.object({ value: rawNumber })).length(gaMetricNames.length),
})

function gaMetrics(row: z.infer<typeof gaRow>): StoredMetrics {
  const [users, sessions, engagedSessions, keyEvents] = row.metricValues.map(item => item.value)
  return { users, sessions, engagedSessions, keyEvents }
}

async function gaReport(connection: GoogleConnection, property: string, range: GoogleDateRange, dimensions: string[], limit: number, offset = 0) {
  if (!/^\d{1,20}$/.test(property)) throw new GoogleError('invalid')
  return googleRequest(connection, `https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`, z.object({
    rows: z.array(gaRow).default([]), rowCount: z.number().int().nonnegative().default(0),
    metadata: z.object({ subjectToThresholding: z.boolean().optional(), dataLossFromOtherRow: z.boolean().optional(),
      samplingMetadatas: z.array(z.unknown()).optional() }).optional(),
  }), {
    dateRanges: [{ startDate: range.from, endDate: range.to }],
    metrics: gaMetricNames.map(name => ({ name })),
    dimensions: dimensions.map(name => ({ name })),
    orderBys: dimensions.length ? [
      { metric: { metricName: 'sessions' }, desc: true },
      ...dimensions.map(dimensionName => ({ dimension: { dimensionName } })),
    ] : [],
    limit, offset,
  })
}

function gaDetail(row: z.infer<typeof gaRow>): ProviderRow {
  if (row.dimensionValues.length !== gaDimensions.length) throw new GoogleError('failed')
  return { grain: 'detail', dimensions: row.dimensionValues.map((value, i) => dim(gaDimensionLabels[i], value.value)), metrics: gaMetrics(row) }
}

export async function googleGaPeriod(connection: GoogleConnection, property: string, range: GoogleDateRange) {
  const report = await gaReport(connection, property, range, [], 1)
  return { metrics: report.rows[0] ? gaMetrics(report.rows[0]) : emptyMetrics.ga4, limited: gaLimited(report) }
}

export async function googleGaPeriodDetails(connection: GoogleConnection, property: string, range: GoogleDateRange) {
  const report = await gaReport(connection, property, range, gaDimensions, 501)
  return { rows: report.rows.slice(0, 500).map(gaDetail), limited: report.rowCount > 500 || gaLimited(report) }
}

function gaLimited(report: Awaited<ReturnType<typeof gaReport>>) {
  return !!(report.metadata?.subjectToThresholding || report.metadata?.dataLossFromOtherRow || report.metadata?.samplingMetadatas?.length)
}

async function gaDay(connection: GoogleConnection, property: string, day: string): Promise<ProviderDay> {
  const range = { from: day, to: day }
  let detailLimited = false
  const [headline, details] = await Promise.all([
    googleGaPeriod(connection, property, range),
    offsetPages(async (offset, limit) => {
      const result = await gaReport(connection, property, range, gaDimensions, limit, offset)
      detailLimited ||= gaLimited(result)
      return { rows: result.rows, count: result.rowCount }
    }, 1500, 8),
  ])
  return { detailLimited: detailLimited || headline.limited || details.limited, rows: [
    total(headline.metrics), ...details.rows.map(gaDetail),
  ] }
}

const searchRow = z.object({
  keys: z.array(z.string().max(4096)).default([]), clicks: rawNumber, impressions: rawNumber, position: rawNumber,
})
function searchMetrics(row: z.infer<typeof searchRow>): StoredMetrics {
  return { clicks: row.clicks, impressions: row.impressions, positionWeight: row.position * row.impressions }
}
async function searchDay(connection: GoogleConnection, site: string, day: string): Promise<ProviderDay> {
  const fields = ['query', 'page', 'device', 'country']
  const get = (dimensions: string[], aggregationType: string, startRow: number, rowLimit: number) =>
    googleRequest(connection, `${searchBase}/sites/${encodeURIComponent(site)}/searchAnalytics/query`, z.object({
      rows: z.array(searchRow).default([]),
    }), { startDate: day, endDate: day, type: 'web', dataState: 'final', dimensions, aggregationType, startRow, rowLimit })
  const [headline, details] = await Promise.all([
    get([], 'byProperty', 0, 1),
    offsetPages(async (offset, limit) => get(fields, 'byPage', offset, limit), 1500, 8),
  ])
  return { detailLimited: details.limited, rows: [
    total(headline.rows[0] ? searchMetrics(headline.rows[0]) : emptyMetrics.search_console),
    ...details.rows.map(row => {
      if (row.keys.length !== fields.length) throw new GoogleError('failed')
      return { grain: 'detail' as const, dimensions: row.keys.map((value, i) => dim(fields[i], value)), metrics: searchMetrics(row) }
    }),
  ] }
}

export function fetchGoogleDay(connection: GoogleConnection, source: Exclude<GoogleSource, 'tag_manager'>, resource: GoogleResource, day: string) {
  if (!isGoogleDate(day)) throw new GoogleError('invalid')
  if (source === 'ads') return adsDay(connection, resource, day)
  if (source === 'ga4') return gaDay(connection, resource.id, day)
  return searchDay(connection, resource.id, day)
}

const tagEntity = z.object({
  tagId: z.string().optional(), triggerId: z.string().optional(), variableId: z.string().optional(),
  name: z.string().optional(), type: z.string().optional(), fingerprint: z.string().optional(),
}).passthrough()
const tagVersion = z.object({
  containerVersionId: z.string().regex(/^\d+$/), name: z.string().optional(),
  tag: z.array(tagEntity).default([]), trigger: z.array(tagEntity).default([]), variable: z.array(tagEntity).default([]),
})
function summarizeVersion(raw: z.infer<typeof tagVersion>): ProviderTagVersion {
  const items = (['tag', 'trigger', 'variable'] as const).flatMap(kind => raw[kind].map(item => {
    const id = item[`${kind}Id`] ?? ''
    if (!id || !/^\d+$/.test(id)) throw new GoogleError('failed')
    const fingerprint = item.fingerprint || createHash('sha256').update(JSON.stringify(item)).digest('hex')
    return { id, fingerprint, name: item.name || id, type: item.type || kind, kind }
  }))
  return { id: raw.containerVersionId, name: raw.name || raw.containerVersionId, items }
}

export async function fetchGoogleTagSnapshot(connection: GoogleConnection, input: string): Promise<ProviderTagSnapshot> {
  const resource = googleResourceId('tag_manager', input)
  const id = gtmPublicId.test(resource) ? (await verifyGoogleResource(connection, 'tag_manager', resource, null)).id : resource
  const [live, header] = await Promise.all([
    googleRequest(connection, `${gtmBase}/${id}/versions:live`, tagVersion.nullable(), undefined, undefined, true),
    googleRequest(connection, `${gtmBase}/${id}/version_headers:latest`,
      z.object({ containerVersionId: z.string().regex(/^\d+$/).optional() }).nullable(), undefined, undefined, true),
  ])
  const saved = header?.containerVersionId && header.containerVersionId !== live?.containerVersionId
    ? await googleRequest(connection, `${gtmBase}/${id}/versions/${header.containerVersionId}`, tagVersion) : live
  return { live: live ? summarizeVersion(live) : null, latestSaved: saved ? summarizeVersion(saved) : null }
}
