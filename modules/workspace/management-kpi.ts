import type { ManagementKpi } from './management-evidence'

export const managementKpiLabels = {
  delivery: 'On-time delivery', backlog: 'Overdue backlog', review: 'Review turnaround',
} as const

const number = new Intl.NumberFormat('en', { maximumFractionDigits: 1 })
export const reviewDuration = (seconds: number) => seconds < 3600
  ? number.format(seconds / 60) + ' min' : number.format(seconds / 3600) + ' hr'

export function formatKpiValue(kind: ManagementKpi['kind'], value: number) {
  if (kind === 'review') return reviewDuration(value)
  return number.format(value) + (kind === 'delivery' ? '%' : '')
}
