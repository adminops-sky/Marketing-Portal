import type { GoogleDateRange, GoogleMetrics, GoogleSource } from './contracts.ts'

const dayMs = 86_400_000

export function isGoogleDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const time = Date.parse(value)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
}

export function addGoogleDays(value: string, days: number) {
  return new Date(Date.parse(value) + days * dayMs).toISOString().slice(0, 10)
}

export function googleRangeLength({ from, to }: GoogleDateRange) {
  return (Date.parse(to) - Date.parse(from)) / dayMs + 1
}

export function comparisonRange(range: GoogleDateRange): GoogleDateRange {
  return { from: addGoogleDays(range.from, -googleRangeLength(range)), to: addGoogleDays(range.from, -1) }
}

export type StoredMetrics = {
  spend?: number
  impressions?: number
  clicks?: number
  conversions?: number
  users?: number
  sessions?: number
  engagedSessions?: number
  keyEvents?: number
  positionWeight?: number
}

export const emptyMetrics: Record<Exclude<GoogleSource, 'tag_manager'>, StoredMetrics> = {
  ads: { spend: 0, impressions: 0, clicks: 0, conversions: 0 },
  ga4: { users: 0, sessions: 0, engagedSessions: 0, keyEvents: 0 },
  search_console: { clicks: 0, impressions: 0, positionWeight: 0 },
}

function ratio(numerator: number | undefined, denominator: number | undefined, scale = 1) {
  return numerator !== undefined && denominator !== undefined && denominator > 0 ? numerator / denominator * scale : null
}

export function presentMetrics(source: GoogleSource, metrics: StoredMetrics): GoogleMetrics {
  const { positionWeight, ...values } = metrics
  if (source === 'ads') return { ...values, costPerConversion: ratio(values.spend, values.conversions) }
  if (source === 'ga4') return { ...values, engagementRate: ratio(values.engagedSessions, values.sessions, 100) }
  if (source === 'search_console') {
    return { ...values, ctr: ratio(values.clicks, values.impressions, 100), position: ratio(positionWeight, values.impressions) }
  }
  return values
}

const metricNames: (keyof StoredMetrics)[] = [
  'spend', 'impressions', 'clicks', 'conversions', 'users', 'sessions', 'engagedSessions', 'keyEvents', 'positionWeight',
]

export function sumMetrics(values: StoredMetrics[], includeUsers: boolean) {
  const sum: StoredMetrics = {}
  for (const name of metricNames) {
    if (!includeUsers && name === 'users') continue
    if (values.some(value => value[name] !== undefined)) {
      sum[name] = values.reduce((total, value) => total + (value[name] ?? 0), 0)
    }
  }
  return sum
}
