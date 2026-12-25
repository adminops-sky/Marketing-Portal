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
