const zone = 'Africa/Cairo'

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const date = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: zone })
const shortDate = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: zone })
const localClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

export function formatPortalTime(value: string | Date) {
  // ICU versions disagree on the date/time separator and AM/PM spacing.
  // Use Cairo wall-clock parts and the same punctuation during SSR and hydration.
  const { day, time } = portalWallTime(value)
  const [year, month, date] = day.split('-')
  const hour = Number(time.slice(0, 2))
  return `${months[Number(month) - 1]} ${Number(date)}, ${year}, ${hour % 12 || 12}:${time.slice(3)} ${hour < 12 ? 'AM' : 'PM'}`
}

export function formatPortalDate(value: string, short = false) {
  return (short ? shortDate : date).format(new Date(value))
}

export function portalWallTime(value: string | Date) {
  const parts = Object.fromEntries(localClock.formatToParts(new Date(value)).map(part => [part.type, part.value]))
  return { day: parts.year + '-' + parts.month + '-' + parts.day, time: parts.hour + ':' + parts.minute, seconds: parts.second }
}
