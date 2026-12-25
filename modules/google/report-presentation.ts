import { googleReportLimit, googleSources, type GoogleReportPeriod, type GoogleMappingStatus, type GoogleMetric, type GoogleSource } from './contracts.ts'
import { addGoogleDays, googleRangeLength, isGoogleDate } from './report-math.ts'

export function reportPeriod(from: string | undefined, to: string | undefined, today: string) {
  const start = from ?? addGoogleDays(today, -28)
  const end = to ?? addGoogleDays(today, -1)
  const length = isGoogleDate(start) && isGoogleDate(end) ? googleRangeLength({ from: start, to: end }) : 0
  return { from: start, to: end, invalid: !(length >= 1 && length <= googleReportLimit && end <= today) }
}

const reportDate = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' })
const shortReportDate = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' })

export function formatGoogleDate(date: string, short = false) {
  return (short ? shortReportDate : reportDate).format(new Date(date))
}

export function asGoogleSource(value: unknown): GoogleSource | undefined {
  return googleSources.find(source => source === value)
}

export const googleMappingLabels: Record<GoogleMappingStatus, string> = {
  pending: 'Awaiting first sync',
  unverified: 'Awaiting verification',
  ready: 'Data available',
  permission: 'Permission required',
  delayed: 'Sync delayed',
  failed: 'Sync failed',
  disconnected: 'Disconnected',
  paused: 'Sync paused',
}

const number = new Intl.NumberFormat('en', { maximumFractionDigits: 2 })
const signed = new Intl.NumberFormat('en', { maximumFractionDigits: 2, signDisplay: 'exceptZero' })
const currencyFormats = new Map<string, Intl.NumberFormat>()

function currencyFormat(currency: string) {
  let formatter = currencyFormats.get(currency)
  if (!formatter) {
    formatter = new Intl.NumberFormat('en', { style: 'currency', currency, currencyDisplay: 'code' })
    currencyFormats.set(currency, formatter)
  }
  return formatter
}

export const googleMetricLabels: Record<GoogleMetric, string> = {
  spend: 'Spend',
  impressions: 'Impressions',
  clicks: 'Clicks',
  conversions: 'Conversions',
  costPerConversion: 'Cost per conversion',
  users: 'Total users',
  activeUsers: 'Active users',
  newUsers: 'New users',
  engagementSeconds: 'User engagement time',
  sessionKeyEventRate: 'Session key event rate',
  revenue: 'Total revenue',
  cpc: 'Cost per click',
  cpm: 'Cost per 1,000 impressions',
  dailyBudget: 'Observed daily budget',
  conversionRate: 'Conversion rate',
  conversionValue: 'Conversion value',
  roas: 'Return on ad spend',
  sessions: 'Sessions',
  engagedSessions: 'Engaged sessions',
  keyEvents: 'Key events',
  engagementRate: 'Engagement rate',
  ctr: 'Click-through rate',
  position: 'Average position',
}

export const sourceMetrics = {
  ads: ['spend', 'impressions', 'clicks', 'ctr', 'cpc', 'cpm', 'conversions', 'costPerConversion', 'conversionRate', 'conversionValue', 'roas'],
  ga4: ['sessions', 'activeUsers', 'users', 'newUsers', 'engagedSessions', 'engagementRate', 'engagementSeconds', 'keyEvents', 'sessionKeyEventRate', 'revenue'],
  search_console: ['clicks', 'impressions', 'ctr', 'position'],
} satisfies Record<GoogleSource, GoogleMetric[]>

// Report groups are independent of the stable column order used by CSV and tables.
export const headlineGroups: Record<GoogleSource, { title:string; metrics:GoogleMetric[] }[]> = {
  ads: [
    {title:'Spend and costs',metrics:['spend','cpc','cpm','costPerConversion']},
    {title:'Ad traffic',metrics:['impressions','clicks','ctr']},
    {title:'Conversions and return',metrics:['conversions','conversionRate','conversionValue','roas']},
  ],
  ga4: [
    {title:'Audience',metrics:['sessions','users','activeUsers','newUsers']},
    {title:'Engagement',metrics:['engagedSessions','engagementRate','engagementSeconds']},
    {title:'Key events and revenue',metrics:['keyEvents','sessionKeyEventRate','revenue']},
  ],
  search_console: [
    {title:'Search visibility',metrics:['impressions','position']},
    {title:'Search traffic',metrics:['clicks','ctr']},
  ],
}

export function googleMetricUnit(metric: GoogleMetric, currency: string | null) {
  switch (metric) {
    case 'engagementSeconds': return 'Seconds'
    case 'roas': return 'Multiple'
    case 'cpc': case 'cpm': case 'revenue': case 'conversionValue': case 'dailyBudget':
    case 'spend': case 'costPerConversion': return currency ?? 'Currency unavailable'
    case 'ctr': case 'engagementRate': case 'sessionKeyEventRate': case 'conversionRate': return 'Percent'
    case 'position': return 'Position'
    default: return 'Count'
  }
}

export function formatGoogleMetric(metric: GoogleMetric, value: number, currency: string | null) {
  const unit = googleMetricUnit(metric, currency)
  if (unit === currency && currency && /^[A-Z]{3}$/.test(currency)) {
    return currencyFormat(currency).format(value)
  }
  return unit === 'Percent' ? number.format(value) + '%' : number.format(value)
}

export function formatGoogleChange(metric: GoogleMetric, current: number, previous: number) {
  if (googleMetricUnit(metric, null) === 'Percent') return signed.format(current - previous) + ' percentage points'
  if (metric === 'position') return signed.format(current - previous) + ' positions'
  if (previous === 0) return current === 0 ? 'No change' : 'Previous value was zero'
  return signed.format((current - previous) / previous * 100) + '%'
}

export function compareReportNumbers(a: number | null | undefined, b: number | null | undefined, direction: 'asc' | 'desc') {
  if (a == null) return b == null ? 0 : 1
  if (b == null) return -1
  return direction === 'asc' ? a - b : b - a
}

// Never present an observed high as the period peak when dates are missing.
export function googlePeakDay(source:GoogleSource, period:Pick<GoogleReportPeriod,'complete'|'trend'>) {
  if (!period.complete || period.trend.length<2) return null
  const metric = source==='ads' ? 'conversions' : source==='ga4' ? 'sessions' : 'clicks'
  let peak = 0
  let date = ''
  let ties = 0
  for (const day of period.trend) {
    const value = day.metrics?.[metric]
    if (value == null) return null
    if (value>peak) {
      date = day.date
      peak = value
      ties = 1
    } else if (value===peak) ties++
  }
  if (!date || ties===period.trend.length) return null
  return googleMetricLabels[metric]+' peaked at '+number.format(peak)+' on '+formatGoogleDate(date)
    +(ties>1 ? ' and '+(ties-1)+' other '+(ties===2?'day':'days') : '')+'.'
}
