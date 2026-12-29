const zone = 'Africa/Cairo'

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const date = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: zone })
const shortDate = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: zone })
const wallClock = (timeZone: string) => new Intl.DateTimeFormat('en-GB', {
  timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})
const localClock = wallClock(zone)

export function formatPortalTime(value: string | Date) {
  // ICU versions disagree on the date/time separator and AM/PM spacing.
  // Use Cairo wall-clock parts and the same punctuation during SSR and hydration.
  const { day, time } = portalWallTime(value)
  const [year, month, date] = day.split('-')
  return `${months[Number(month) - 1]} ${Number(date)}, ${year}, ${clockText(time)}`
}

/** "2:30 PM", from "14:30" or "14:30:00". */
export function clockText(time: string) {
  const hour = Number(time.slice(0, 2))
  return `${hour % 12 || 12}:${time.slice(3, 5)} ${hour < 12 ? 'AM' : 'PM'}`
}

export function formatPortalDate(value: string, short = false) {
  return (short ? shortDate : date).format(new Date(value))
}

/** "9 Sep 2026", or "9 Sep 2026, 14:05" with the time. Use it for every short date: browsers disagree on "Sept" and "at 14:05". */
export function dayText(value: string | number | Date, timeZone: string, { year = true, time = false } = {}) {
  if (Number.isNaN(new Date(value).getTime())) return '—'
  const wall = portalWallTime(value, timeZone), [y, month, day] = wall.day.split('-')
  return `${Number(day)} ${months[Number(month) - 1]}${year ? ' ' + y : ''}${time ? ', ' + wall.time : ''}`
}

export function portalWallTime(value: string | number | Date, timeZone = zone) {
  const parts = Object.fromEntries((timeZone === zone ? localClock : wallClock(timeZone)).formatToParts(new Date(value)).map(part => [part.type, part.value]))
  return { day: parts.year + '-' + parts.month + '-' + parts.day, time: parts.hour + ':' + parts.minute, seconds: parts.second }
}

/** "12 days late", or nothing when it is not late. Both days look like "2026-09-08". */
export function daysLate(due: string, today: string) {
  const days = (Date.parse(today) - Date.parse(due)) / 864e5
  return days > 0 ? days === 1 ? '1 day late' : days + ' days late' : ''
}
