import type { TimeQuery } from './time-management.ts'

export const durationUnits = { minutes:60, hours:3600, days:86400 } as const
export const durationModes = { any:'Any duration', lessThan:'Less than', atLeast:'At least', between:'Between' } as const
export type DurationUnit = keyof typeof durationUnits
export type DurationMode = keyof typeof durationModes

export function durationInSeconds(value:unknown,unit:DurationUnit) {
  if (typeof value!=='string' || !/^\d{1,16}(\.\d{1,12})?$/.test(value)) return null
  const [integer,fraction=''] = value.split('.')
  const denominator = 10n ** BigInt(fraction.length)
  const numerator = BigInt(integer+fraction) * BigInt(durationUnits[unit])
  if (numerator % denominator !== 0n || numerator / denominator > BigInt(Number.MAX_SAFE_INTEGER)) return null
  return Number(numerator/denominator)
}

export function durationDisplay(seconds:number,unit:DurationUnit) {
  const value = (seconds/durationUnits[unit]).toFixed(9).replace(/\.?0+$/,'') || '0'
  return { value,approximate:durationInSeconds(value,unit)!==seconds }
}

function choice<T extends string>(catalog:Record<T,unknown>,value:unknown,fallback:T):T {
  return typeof value==='string' && Object.hasOwn(catalog,value) ? value as T : fallback
}

export function durationSelection(query:TimeQuery) {
  return {
    unit:choice<DurationUnit>(durationUnits,query.unit,'minutes'),
    mode:choice<DurationMode>(durationModes,query.duration,'any'),
  }
}

export function durationBounds(query:TimeQuery) {
  const {unit,mode} = durationSelection(query)
  const invalid = {valid:false} as const
  if ((query.duration!==undefined && query.duration!==mode) || (query.unit!==undefined && query.unit!==unit)) return invalid
  function bound(name:'minimum'|'maximum') {
    const exact = query[name+'Seconds']
    if (exact!==undefined && exact!=='') {
      return typeof exact==='string' && /^\d{1,16}$/.test(exact) && Number.isSafeInteger(Number(exact)) ? Number(exact) : false
    }
    const raw = query[name]
    return raw===undefined || raw==='' ? null : durationInSeconds(raw,unit) ?? false
  }
  const min = mode==='between' || mode==='atLeast' ? bound('minimum') : null
  const max = mode==='between' || mode==='lessThan' ? bound('maximum') : null
  if (min===false || max===false || (mode==='atLeast' && min===null) || (mode==='lessThan' && max===null)
    || (min!==null && max!==null && min>max)) return invalid
  return { valid:true,min,max,exclusive:mode==='lessThan' } as const
}

export function durationQueryParams(query:TimeQuery) {
  const params:Record<string,string> = {}
  for (const name of ['duration','unit','minimum','maximum','minimumSeconds','maximumSeconds']) {
    const value = query[name]
    if (typeof value==='string' && value.length<=30) params[name] = value
  }
  return params
}

export function compactDuration(seconds: number) {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor(seconds / 3600) % 24;
  const minutes = Math.floor(seconds / 60) % 60;
  const rest = seconds % 60;
  return (
    [days && days + " d", hours && hours + " h", minutes && minutes + " m", rest && rest + " s"]
      .filter(Boolean)
      .join(" ") || "0 s"
  );
}
