export const googleSources = ['ads', 'ga4', 'search_console'] as const
export type GoogleSource = typeof googleSources[number]

export const googleSourceLabels: Record<GoogleSource, string> = {
  ads: 'Google Ads',
  ga4: 'Google Analytics 4',
  search_console: 'Google Search Console',
}

export const googleResourceFields = {
  ads: { label: 'Ads customer ID', hint: 'Enter the 10-digit customer ID, with or without dashes.' },
  ga4: { label: 'GA4 property ID', hint: 'Enter the numeric property ID shown in Google Analytics Admin.' },
  search_console: { label: 'Search Console property', hint: 'Enter the exact URL-prefix property or a domain property such as sc-domain:example.com.' },
} satisfies Record<GoogleSource, { label: string; hint: string }>

export const googleReportLimit = 92
export const googleHistoryDays = { min: 7, max: 365, default: 90 } as const
export const googleRefreshHours = { min: 1, max: 168, default: 24 } as const
export const googlePrioritiesLimit = 1000

export type GoogleGrantStatus = 'connected' | 'disconnected' | 'permission'
export type GoogleMappingStatus = 'pending' | 'unverified' | 'ready' | 'permission' | 'delayed'
  | 'failed' | 'disconnected' | 'paused'
export type GoogleReportStatus = GoogleMappingStatus | 'unavailable' | 'unmapped' | 'partial'

export type GoogleClient = { id: string; name: string }
export type GoogleResource = {
  id: string
  name: string
  managerId: string | null
  timezone: string | null
  currency: string | null
}

export type GoogleMapping = {
  id: string
  clientId: string
  source: GoogleSource
  resourceId: string
  resourceName: string
  managerId: string | null
  timezone: string | null
  currency: string | null
  historyDays: number
  refreshHours: number
  priorities: string
  syncEnabled: boolean
  lastSuccessAt: string | null
  diagnostic: string | null
  requestId: string | null
  status: GoogleMappingStatus
}

export type GoogleSettings = {
  enabled: boolean
  setup: {
    callbackUrl: string | null
    missing: string[]
    mappingStorage: boolean
    workerSecret: boolean
    vaultReady: boolean | null
  }
  sources: {source: GoogleSource; status: GoogleGrantStatus}[]
  clients: GoogleClient[]
  mappings: GoogleMapping[]
}

export type GoogleMappingInput = {
  clientId: string
  source: GoogleSource
  resourceId: string
  managerId?: string | null
  historyDays?: number
  refreshHours?: number
  priorities?: string
}

export type GoogleDateRange = { from: string; to: string }
export type GoogleGrain = 'total' | 'campaign' | 'ad_group' | 'detail'
export type GoogleMetric = 'spend' | 'impressions' | 'clicks' | 'conversions' | 'costPerConversion'
  | 'cpc' | 'cpm' | 'conversionRate' | 'conversionValue' | 'roas' | 'dailyBudget'
  | 'activeUsers' | 'newUsers' | 'engagementSeconds' | 'sessionKeyEventRate' | 'revenue'
  | 'users' | 'sessions' | 'engagedSessions' | 'keyEvents' | 'engagementRate' | 'ctr' | 'position'
export type GoogleMetrics = Partial<Record<GoogleMetric, number | null>>
export type GoogleDimension = { key: string; id: string; label: string }
export type GoogleReportRow = {
  id: string
  grain: Exclude<GoogleGrain, 'total'>
  dimensions: GoogleDimension[]
  metrics: GoogleMetrics
  previous?: GoogleMetrics
}

export type GoogleReportPeriod = {
  range: GoogleDateRange
  complete: boolean
  coveredDays: number
  expectedDays: number
  lastCoveredDate: string | null
  totals: GoogleMetrics | null
  trend: { date: string; metrics: GoogleMetrics | null }[]
}

export type GoogleReport = {
  source: GoogleSource
  client: GoogleClient
  mapping: GoogleMapping | null
  status: GoogleReportStatus
  current: GoogleReportPeriod | null
  previous: GoogleReportPeriod | null
  rows: GoogleReportRow[]
  detailLimited: boolean
}
