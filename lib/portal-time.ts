const zone = 'Africa/Cairo'

const dateTime = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: zone })
const date = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: zone })
const shortDate = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: zone })
const localClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

export function formatPortalTime(value: string | Date) {
  return dateTime.format(new Date(value))
}

export function formatPortalDate(value: string, short = false) {
  return (short ? shortDate : date).format(new Date(value))
}

export function portalWallTime(value: string | Date) {
  const parts = Object.fromEntries(localClock.formatToParts(new Date(value)).map(part => [part.type, part.value]))
  return { day: parts.year + '-' + parts.month + '-' + parts.day, time: parts.hour + ':' + parts.minute, seconds: parts.second }
}
