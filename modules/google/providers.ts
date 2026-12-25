import 'server-only'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import type { GoogleDateRange, GoogleDimension, GoogleGrain, GoogleResource, GoogleSource } from './contracts.ts'
import { GoogleError, type GoogleConfig } from './oauth.ts'
import { emptyMetrics, isGoogleDate, type StoredMetrics } from './report-math.ts'

type GoogleConnection = { config: GoogleConfig; token: string; signal?: AbortSignal }
type ProviderRow = { grain: GoogleGrain; dimensions: GoogleDimension[]; metrics: StoredMetrics }
type ProviderDay = { rows: ProviderRow[]; detailLimited: boolean }

const adsId = /^\d{10}$/
const formattedAdsId = /^\d{3}-\d{3}-\d{4}$/
const gaId = /^(?:properties\/)?(\d{1,20})$/
const domain = /^sc-domain:(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]{2,63}$/i
const isoCurrency = z.string().regex(/^[A-Z]{3}$/)
const dateZone = z.string().min(1).max(100).refine(value => {
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return true } catch { return false }
})
const rawNumber = z.union([z.number(), z.string().regex(/^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i)]).transform(Number).pipe(z.number())
const name = z.string().min(1).max(2048)
const next = z.string().optional()
const searchBase = 'https://www.googleapis.com/webmasters/v3'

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
  } else if (source === 'search_console') {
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
  body?: object, extraHeaders?: HeadersInit): Promise<T> {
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
    if (response.ok) {
      const parsed = schema.safeParse(raw)
      if (!parsed.success) throw new GoogleError('failed')
      return parsed.data
    }
    const identifier = response.headers.get('request-id') ?? response.headers.get('x-goog-request-id')
    const requestId = identifier && /^[a-zA-Z0-9_-]{1,100}$/.test(identifier) ? identifier : undefined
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
      throw new GoogleError(quota ? 'rate' : 'unavailable', wait, requestId)
    }
    if (reasons.has('SERVICE_DISABLED') || reasons.has('accessNotConfigured')) throw new GoogleError('apiDisabled', undefined, requestId)
    if (reasons.has('ACCESS_TOKEN_SCOPE_INSUFFICIENT')) throw new GoogleError('scope', undefined, requestId)
    if (response.status === 401 || errorStatus?.status === 'UNAUTHENTICATED') throw new GoogleError('authExpired', undefined, requestId)
    if (url.startsWith('https://googleads.googleapis.com/')) {
      if (reasons.has('CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION')
        || (Number(connection.config.adsVersion.slice(1)) <= 24 && reasons.has('ACTION_NOT_PERMITTED'))) {
        throw new GoogleError('adsProduction', undefined, requestId)
      }
      if (['CUSTOMER_NOT_FOUND','CUSTOMER_NOT_ENABLED','USER_PERMISSION_DENIED',
        'INVALID_LOGIN_CUSTOMER_ID_SERVING_CUSTOMER_ID_COMBINATION'].some(reason => reasons.has(reason))) {
        throw new GoogleError('adsCustomer', undefined, requestId)
      }
    }
    if (response.status === 400 && (url.includes(':runReport') || url.includes(':checkCompatibility') ||
      reasons.has('PROHIBITED_SEGMENT_WITH_METRIC_IN_SELECT_OR_WHERE_CLAUSE') || reasons.has('UNRECOGNIZED_FIELD'))) {
      throw new GoogleError('incompatible', undefined, requestId)
    }
    if (response.status === 404) throw new GoogleError('resourceMissing', undefined, requestId)
    if (response.status === 403) throw new GoogleError('permission', undefined, requestId)
    throw new GoogleError('failed', undefined, requestId)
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
    if (!customer || customer.id !== id) throw new GoogleError('adsCustomer')
    if (customer.manager) throw new GoogleError('adsManager')
    return adResource(customer, managerId)
  }
  if (source === 'ga4') {
    const property = await googleRequest(connection, `${gaAdmin}/properties/${id}`, gaProperty)
    if (property.name !== 'properties/' + id) throw new GoogleError('resourceMissing')
    await googleRequest(connection, gaEndpoint(id) + ':checkCompatibility', z.object({}), gaFields([]))
    return { id, name: property.displayName, timezone: property.timeZone, currency: property.currencyCode, managerId: null }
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
    const results = await Promise.allSettled(logins.slice(0, 8).map(async login => {
      try {
        return [await verifyGoogleResource(connection,'ads',login,null)]
      } catch (error) {
        if (!(error instanceof GoogleError && error.code==='adsManager')) throw error
        return listGoogleResources(connection,'ads',login)
      }
    }))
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
  throw new GoogleError('invalid')
}

const adsMetrics = z.object({
  costMicros: rawNumber.default(0), impressions: rawNumber.default(0),
  clicks: rawNumber.default(0), conversions: rawNumber.default(0),
  interactions: rawNumber.default(0), conversionsValue: rawNumber.default(0),
})
const adsDimension = z.object({ id: z.string().regex(/^\d+$/), name })
const adsMetricFields = 'metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.interactions, metrics.conversions_value'
function adMetrics(value: z.infer<typeof adsMetrics>): StoredMetrics {
  return { interactions: value.interactions, conversionValue: value.conversionsValue,
    spend: value.costMicros / 1_000_000, impressions: value.impressions, clicks: value.clicks, conversions: value.conversions }
}
const dim = (key: string, id: string, label = id): GoogleDimension => ({ key, id, label })
const total = (metrics: StoredMetrics): ProviderRow => ({ grain: 'total', dimensions: [], metrics })

async function adsDay(connection: GoogleConnection, resource: GoogleResource, day: string): Promise<ProviderDay> {
  const get = <T,>(fields: string, resourceName: string, rowSchema: z.ZodType<T>, cap?: number) =>
    adsSearch(connection, resource.id, resource.managerId,
      `SELECT ${fields ? fields + ', ' : ''}${adsMetricFields} FROM ${resourceName} WHERE segments.date = '${day}'`, rowSchema, cap)
  const [customer, campaigns, groups, devices, terms] = await Promise.all([
    get('', 'customer', z.object({ metrics: adsMetrics.optional() }), 1),
    get('campaign.id, campaign.name, campaign_budget.id, campaign_budget.amount_micros', 'campaign',
      z.object({ campaign: adsDimension, metrics: adsMetrics,
        campaignBudget: z.object({id: z.string(), amountMicros: rawNumber.optional()}).optional() }), 2),
    get('campaign.id, campaign.name, ad_group.id, ad_group.name', 'ad_group',
      z.object({ campaign: adsDimension, adGroup: adsDimension, metrics: adsMetrics }), 2),
    get('segments.device', 'customer', z.object({segments:z.object({device:name}),metrics:adsMetrics}), 1),
    get('search_term_view.search_term, campaign.id, campaign.name, ad_group.id, ad_group.name', 'search_term_view',
      z.object({searchTermView:z.object({searchTerm:name}),campaign:adsDimension,adGroup:adsDimension,metrics:adsMetrics}), 1)
      .catch(error => {
        if (error instanceof GoogleError && error.code === 'incompatible') return {limited:true, rows:[]}
        throw error
      }),
  ])
  const headline = customer.rows[0]?.metrics
  const totals = headline ? adMetrics(headline) : {...emptyMetrics.ads, interactions:0, conversionValue:0}
  // Shared budgets count once. The worker stores a current observation, never a historical backfill.
  const budgets = new Map<string, number>()
  for (const {campaignBudget} of campaigns.rows) {
    if (campaignBudget?.amountMicros) budgets.set(campaignBudget.id, campaignBudget.amountMicros / 1_000_000)
  }
  if (!campaigns.limited && budgets.size && campaigns.rows.every(row => row.campaignBudget?.amountMicros)) {
    totals.dailyBudget = [...budgets.values()].reduce((sum, value) => sum + value, 0)
  }
  return { detailLimited: campaigns.limited || groups.limited || devices.limited || terms.limited, rows: [
    total(totals),
    ...campaigns.rows.map(row => ({ grain: 'campaign' as const, dimensions: [dim('campaign', row.campaign.id, row.campaign.name)], metrics: adMetrics(row.metrics) })),
    ...groups.rows.map(row => ({ grain: 'ad_group' as const, dimensions: [dim('campaign', row.campaign.id, row.campaign.name),
      dim('adGroup', row.adGroup.id, row.adGroup.name)], metrics: adMetrics(row.metrics) })),
    ...devices.rows.map(row => ({grain:'detail' as const,dimensions:[dim('device',row.segments.device)],metrics:adMetrics(row.metrics)})),
    ...terms.rows.map(row => ({grain:'detail' as const,dimensions:[dim('searchTerm',row.searchTermView.searchTerm),
      dim('campaign',row.campaign.id,row.campaign.name),dim('adGroup',row.adGroup.id,row.adGroup.name)],metrics:adMetrics(row.metrics)})),
  ] }
}

const gaMetricNames = ['totalUsers', 'sessions', 'engagedSessions', 'keyEvents', 'activeUsers', 'newUsers',
  'userEngagementDuration', 'sessionKeyEventRate', 'totalRevenue']
const gaBreakdowns = [
  ['sessionDefaultChannelGroup', 'sessionSourceMedium', 'sessionCampaignName'],
  ['landingPage'], ['deviceCategory', 'country'],
]
const gaLabels:Record<string,string> = {sessionDefaultChannelGroup:'channel',sessionSourceMedium:'sourceMedium',
  sessionCampaignName:'campaign',deviceCategory:'device'}
const gaEndpoint = (property:string) => `https://analyticsdata.googleapis.com/v1beta/properties/${property}`
function gaFields(dimensions:string[]) {
  return { metrics: gaMetricNames.map(name => ({name})), dimensions: dimensions.map(name => ({name})) }
}
const gaRow = z.object({
  dimensionValues: z.array(z.object({ value: z.string().max(4096).default('') })).default([]),
  metricValues: z.array(z.object({ value: rawNumber })).length(gaMetricNames.length),
})

function gaMetrics(row: z.infer<typeof gaRow>): StoredMetrics {
  const [users, sessions, engagedSessions, keyEvents, activeUsers, newUsers, engagementSeconds, keyRate, revenue] = row.metricValues.map(item => item.value)
  return { users, sessions, engagedSessions, keyEvents, activeUsers, newUsers, engagementSeconds, revenue,
    keySessions: sessions * keyRate }
}

async function gaReport(connection: GoogleConnection, property: string, range: GoogleDateRange, dimensions: string[], limit: number, offset = 0) {
  if (!/^\d{1,20}$/.test(property)) throw new GoogleError('invalid')
  return googleRequest(connection, gaEndpoint(property) + ':runReport', z.object({
    rows: z.array(gaRow).default([]), rowCount: z.number().int().nonnegative().default(0),
    metadata: z.object({ subjectToThresholding: z.boolean().optional(), dataLossFromOtherRow: z.boolean().optional(),
      samplingMetadatas: z.array(z.unknown()).optional() }).optional(),
  }), {
    dateRanges: [{ startDate: range.from, endDate: range.to }],
    ...gaFields(dimensions),
    orderBys: dimensions.length ? [
      { metric: { metricName: 'sessions' }, desc: true },
      ...dimensions.map(dimensionName => ({ dimension: { dimensionName } })),
    ] : [],
    limit, offset,
  })
}

function gaDetail(row: z.infer<typeof gaRow>, dimensions:string[]): ProviderRow {
  if (row.dimensionValues.length !== dimensions.length) throw new GoogleError('failed')
  return { grain: 'detail', dimensions: row.dimensionValues.map((value, i) => dim(gaLabels[dimensions[i]] ?? dimensions[i], value.value)), metrics: gaMetrics(row) }
}

export async function googleGaPeriod(connection: GoogleConnection, property: string, range: GoogleDateRange) {
  const report = await gaReport(connection, property, range, [], 1)
  return { metrics: report.rows[0] ? gaMetrics(report.rows[0]) : emptyMetrics.ga4, limited: gaLimited(report) }
}

export async function googleGaPeriodDetails(connection: GoogleConnection, property: string, range: GoogleDateRange) {
  const groups = await Promise.all(gaBreakdowns.map(dimensions =>
    gaReport(connection, property, range, dimensions, 501).then(report=>({
      rows:report.rows.slice(0,500).map(row=>gaDetail(row,dimensions)),
      limited:report.rowCount>500 || gaLimited(report),
    })).catch(incompatibleGaBreakdown)))
  return {rows:groups.flatMap(group => group.rows), limited: groups.some(group => group.limited)}
}

function incompatibleGaBreakdown(error:unknown): {rows:ProviderRow[]; limited:boolean} {
  if (error instanceof GoogleError && error.code==='incompatible') return {rows:[],limited:true}
  throw error
}

function gaLimited(report: Awaited<ReturnType<typeof gaReport>>) {
  return !!(report.metadata?.subjectToThresholding || report.metadata?.dataLossFromOtherRow || report.metadata?.samplingMetadatas?.length)
}

async function gaDay(connection: GoogleConnection, property: string, day: string): Promise<ProviderDay> {
  const range = { from: day, to: day }
  const [headline, ...groups] = await Promise.all([
    googleGaPeriod(connection, property, range),
    ...gaBreakdowns.map(dimensions => {
      let limited = false
      return offsetPages(async (offset, limit) => {
        const result = await gaReport(connection, property, range, dimensions, limit, offset)
        limited ||= gaLimited(result)
        return { rows: result.rows.map(row => gaDetail(row, dimensions)), count: result.rowCount }
      }, 1500, 8).then(details=>({rows:details.rows,limited:limited || details.limited})).catch(incompatibleGaBreakdown)
    }),
  ])
  return { detailLimited: headline.limited || groups.some(group => group.limited),
    rows: [total(headline.metrics), ...groups.flatMap(group => group.rows)] }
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
  const [headline, ...groups] = await Promise.all([
    get([], 'byProperty', 0, 1),
    ...fields.map(async field => {
      const results = await offsetPages(async (offset, limit) =>
        get([field], field === 'page' ? 'byPage' : 'byProperty', offset, limit), 1500, 8)
      return {limited:results.limited,rows:results.rows.map(row => {
        if (row.keys.length !== 1) throw new GoogleError('failed')
        return {grain:'detail' as const, dimensions:[dim(field,row.keys[0])], metrics:searchMetrics(row)}
      })}
    }),
  ])
  return { detailLimited: groups.some(group => group.limited), rows: [
    total(headline.rows[0] ? searchMetrics(headline.rows[0]) : emptyMetrics.search_console),
    ...groups.flatMap(group => group.rows),
  ] }
}

export function fetchGoogleDay(connection: GoogleConnection, source: GoogleSource, resource: GoogleResource, day: string) {
  if (!isGoogleDate(day)) throw new GoogleError('invalid')
  if (source === 'ads') return adsDay(connection, resource, day)
  if (source === 'ga4') return gaDay(connection, resource.id, day)
  if (source === 'search_console') return searchDay(connection, resource.id, day)
  throw new GoogleError('invalid')
}
