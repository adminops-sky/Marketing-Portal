import { dayText } from '../../lib/portal-time.ts'

export const targetPeriods={week:'Week',month:'Month',quarter:'Quarter'} as const
export type TargetPeriod=keyof typeof targetPeriods

/** `elapsed` is the share of working days before today, `left` the working days from today on. */
export function pace({amount,actual,elapsed,left}:{amount:number;actual:number;elapsed:number;left:number}) {
  const share=actual/amount
  return {
    share, expected:Math.round(amount*elapsed), perDay:left ? Math.ceil(Math.max(0,amount-actual)/left) : null,
    status:share>=1 ? 'Reached' : elapsed>=1 ? 'Missed' : !elapsed ? '' : share>=elapsed ? 'On pace' : 'Behind pace',
  }
}

/** For a short list: everything behind pace first, then others up to five rows. */
export function shortList<T extends Parameters<typeof pace>[0]>(rows:readonly T[]) {
  const behind=rows.filter(row=>pace(row).status==='Behind pace')
  return [...behind,...rows.filter(row=>!behind.includes(row)).slice(0,Math.max(0,5-behind.length))]
}

const month=new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'})
/** `start` is the first day of the period. */
export function periodTitle(period:TargetPeriod,start:string) {
  const at=new Date(start)
  if (period==='month') return month.format(at)
  if (period==='quarter') return 'Q'+(at.getUTCMonth()/3+1)+' '+at.getUTCFullYear()
  return dayText(at,'UTC')+' – '+dayText(at.getTime()+6*86400000,'UTC')
}

export function shiftPeriod(period:TargetPeriod,start:string,by:number) {
  const [year,month,date]=start.split('-').map(Number)
  return new Date(period==='week' ? Date.UTC(year,month-1,date+7*by) : Date.UTC(year,month-1+by*(period==='month' ? 1 : 3),1)).toISOString().slice(0,10)
}
