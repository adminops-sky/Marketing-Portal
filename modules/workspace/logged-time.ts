import { compactDuration } from './time-management.ts'
import { durationUnits } from './duration-filter.ts'

export const loggedUnits = {auto:'Auto',minutes:'Minutes',hours:'Hours',days:'Days'} as const
export type LoggedUnit = keyof typeof loggedUnits

export function loggedUnit(value:unknown):LoggedUnit {
  return typeof value==='string' && Object.hasOwn(loggedUnits,value) ? value as LoggedUnit : 'auto'
}

export function loggedTime(seconds:number|null|undefined,unit:LoggedUnit) {
  if (seconds===null || seconds===undefined) return {label:'Unavailable',exact:null}
  if (unit==='auto') return {label:seconds===0 ? '0 min' : compactDuration(seconds),exact:null}
  const suffix={minutes:'min',hours:'h',days:'d'}[unit]
  const count=seconds/durationUnits[unit]
  const value=Number(count.toFixed(count>0 && count<0.0001 ? 6 : 4))
  return {label:value.toLocaleString('en',{maximumFractionDigits:6})+' '+suffix,
    exact:value*durationUnits[unit]===seconds ? null : compactDuration(seconds)}
}
