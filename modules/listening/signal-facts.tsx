import { ShieldAlert } from 'lucide-react'
import { formatPortalTime } from '@/lib/portal-time'
import type { Signal } from '@/modules/workspace/data'

export function SignalTime({signal}:{signal:Signal}) {
  const time = signal.published_at ?? signal.observed_at
  return <>{!signal.published_at && 'Collected '}<time dateTime={time}>{formatPortalTime(time)}</time></>
}

export function SignalFlag({signal}:{signal:Signal}) {
  return signal.alert_type && <span className="badge signal-alert"><ShieldAlert size={14} aria-hidden="true"/>{signal.alert_type}</span>
}
