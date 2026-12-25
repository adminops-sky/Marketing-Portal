import type { DailyCount, Lead } from './journey'

type Activity = Pick<Lead,'received_at'|'qualified_at'|'handoff_at'> & {source?:string}

export function inquiryTrend(leads:Activity[], now:number, timeZone:string, days:7|30, activity:DailyCount[]=[]) {
  const date=new Intl.DateTimeFormat('sv-SE',{timeZone})
  // Step through calendar labels in UTC so a local clock change cannot skip a day.
  const last=Date.parse(date.format(now))
  const rows=Array.from({length:days},(_,i)=>({
    day:new Date(last-(days-1-i)*86400000).toISOString().slice(0,10),
    inquiries:0,qualifications:0,handoffs:0,
  }))
  const daily=new Map(rows.map(row=>[row.day,row]))
  const receipts=new Map<string,number>()
  function dayOf(value:string|undefined) {
    if (!value) return
    const at=Date.parse(value)
    if (!Number.isFinite(at) || at>now || at<last-days*86400000) return
    return daily.get(date.format(at))
  }
  for (const lead of leads) {
    const received=dayOf(lead.received_at)
    if (received) {
      received.inquiries++
      const source=lead.source?.trim() || 'Unspecified'
      receipts.set(source,(receipts.get(source) ?? 0)+1)
    }
    const qualified=dayOf(lead.qualified_at)
    if (qualified) qualified.qualifications++
    const handedOff=dayOf(lead.handoff_at)
    if (handedOff) handedOff.handoffs++
  }
  for (const event of activity) {
    const row=daily.get(event.day)
    if (!row) continue
    row[event.measure]+=event.count
    if (event.measure==='inquiries') {
      const source=event.source || 'Unspecified'
      receipts.set(source,(receipts.get(source)??0)+event.count)
    }
  }
  const sources=Array.from(receipts,([source,count])=>({source,count}))
    .sort((a,b)=>b.count-a.count || a.source.localeCompare(b.source,'en'))
  return {daily:rows,sources}
}

export function sourceBreakdown(sources:ReturnType<typeof inquiryTrend>['sources'], limit:number) {
  const shown=sources.length>limit ? limit-1 : sources.length
  const slices=sources.slice(0,shown)
  const others=sources.slice(shown)
  if (others.length) {
    slices.push({
      source:`${others.length} more sources`,
      count:others.reduce((n,row)=>n+row.count,0),
    })
  }
  return {slices,others,total:slices.reduce((n,row)=>n+row.count,0)}
}

// Natural cubic splines can overshoot the observations. Check the derivatives
// at each end of every equally spaced interval before using a smooth curve.
export function trendCurve(values:number[]) {
  if (values.length<3 || values.some(v=>!Number.isFinite(v)) || values.filter(v=>v!==0).length<2) return 'linear'
  const n=values.length-1
  const slopes=[1/2], derivatives=[1.5*(values[1]-values[0])]
  for (let i=1;i<=n;i++) {
    const scale=(i===n ? 2 : 4)-slopes[i-1]
    const rhs=3*(values[Math.min(i+1,n)]-values[i-1])
    slopes.push(1/scale)
    derivatives.push((rhs-derivatives[i-1])/scale)
  }
  for (let i=n-1;i>=0;i--) derivatives[i]-=slopes[i]*derivatives[i+1]
  // Ordered Bezier controls guarantee no invented extrema or bumps on flat days.
  for (let i=0;i<n;i++) {
    const delta=values[i+1]-values[i]
    const a=derivatives[i], b=derivatives[i+1]
    if (!delta || a*delta<0 || b*delta<0 || Math.abs(a+b)>3*Math.abs(delta)) return 'monotone'
  }
  return 'natural'
}
