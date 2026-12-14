import { loggedTime, type LoggedUnit } from './logged-time'

export function LoggedTime({seconds,unit}:{seconds:number|null|undefined;unit:LoggedUnit}) {
  const {label,exact}=loggedTime(seconds,unit)
  return exact ? <span title={exact}>{label}<span className="sr-only">, exact duration {exact}</span></span> : <span>{label}</span>
}
