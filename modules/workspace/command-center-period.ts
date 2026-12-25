import { portalWallTime } from '../../lib/portal-time.ts'

type CalendarPeriod = 'day' | 'month' | 'year'
export type ChartPeriod = CalendarPeriod | 'range'
export type PeriodQuery = Record<string, string | string[] | undefined>
export const activityRangeLimit = 93

const dateTime = (day: string) => new Date(day + 'T12:00:00Z')
const dayMs = 86_400_000

function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false
  const date = dateTime(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value
}

export function activityRangeDays(from: string, to: string) {
  return 1 + (dateTime(to).getTime() - dateTime(from).getTime()) / dayMs
}

export function startOfActivityRange(today: string) {
  return new Date(dateTime(today).getTime() - 29 * dayMs).toISOString().slice(0,10)
}

type PeriodSelection =
  | {unit:CalendarPeriod; date:string; end?:never}
  | {unit:'range'; date:string; end:string}

export function chartPeriod(query: PeriodQuery, limit=activityRangeLimit): PeriodSelection & { today:string; label:string } {
  const today = portalWallTime(new Date()).day
  if (query.period === 'range') {
    const from = query.from
    const to = query.to
    const valid = isDay(from) && isDay(to) && from <= to && to <= today && activityRangeDays(from,to) <= limit
    const date = valid ? from : startOfActivityRange(today)
    const end = valid ? to : today
    const label = new Intl.DateTimeFormat('en',{year:'numeric',month:'short',day:'numeric',timeZone:'UTC'})
      .formatRange(dateTime(date),dateTime(end))
    return {unit:'range',date,end,label,today}
  }

  const unit = query.period === 'day' || query.period === 'year' ? query.period : 'month'
  const value = typeof query.date === 'string' ? query.date : ''
  const candidate = unit === 'year' && /^\d{4}$/.test(value) ? value + '-01-01'
    : unit === 'month' && /^\d{4}-\d{2}$/.test(value) ? value + '-01' : value
  const date = isDay(candidate) && candidate <= today ? candidate : today
  const label = new Intl.DateTimeFormat('en', unit === 'year' ? { year: 'numeric', timeZone: 'UTC' }
    : { month: 'long', day: unit === 'day' ? 'numeric' : undefined, year: 'numeric', timeZone: 'UTC' })
    .format(dateTime(date))
  return {unit,date,label,today}
}

export function chartPeriodParams(period: PeriodSelection) {
  return new URLSearchParams(period.unit === 'range'
    ? {period:period.unit,from:period.date,to:period.end}
    : {period:period.unit,date:period.date})
}

export function reportingDays({unit,date,end,today}:ReturnType<typeof chartPeriod>) {
  if (unit==='range' || unit==='day') return {from_day:date,to_day:end ?? date}
  const from_day = unit==='year' ? date.slice(0,4)+'-01-01' : date.slice(0,7)+'-01'
  const last = dateTime(from_day)
  last.setUTCMonth(last.getUTCMonth()+(unit==='year'?12:1),0)
  const through = last.toISOString().slice(0,10)
  return {from_day,to_day:through<today ? through : today}
}
