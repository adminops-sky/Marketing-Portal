type Counts = {inquiries:number; qualified:number; handoffs:number; won:number}
type Breakdown = Counts & {
  label:string
  revenue?:{currency:string|null; amount:string|null}[]
}
export type ReportData = {
  month:string
  zone:string
  canExport:boolean
  totals:Counts
  campaigns:Breakdown[]
  pipelines:Breakdown[]
  agents:{
    label:string; qualified:number; held:number; handoffs:number; won:number
    open:number; overdue:number; attempt:number|null; contact:number|null
  }[]
  meetings:{scheduled:number; unconfirmed:number; held:number; missing:number; submitted:number; noShow:number; cancelled:number}
}

export function reportTables(data:ReportData,search:string) {
  const matches = (row:{label:string}) => row.label.toLowerCase().includes(search.trim().toLowerCase())
  const sales = (title:string, rows:Breakdown[]) => ({
    title,
    headers:[title,'Inquiries','Qualified','Accepted handoffs','Won',...(rows.some(r=>r.revenue)?['Won revenue']:[])],
    rows:rows.filter(matches).map(r=>[
      r.label,r.inquiries,r.qualified,r.handoffs,r.won,
      ...(r.revenue ? [r.revenue.map(v=>v.currency && v.amount!=null ? v.currency+' '+v.amount : 'Amount unavailable').join(' · ') || '—'] : []),
    ]),
  })
  const agents = data.agents.filter(matches)
  const m = data.meetings
  return [
    sales('Campaign',data.campaigns),
    sales('Pipeline',data.pipelines),
    {title:'Agent contributions', headers:['Agent','Qualified','Meetings held','Accepted handoffs','Won'],
      rows:agents.map(a=>[a.label,a.qualified,a.held,a.handoffs,a.won])},
    {title:'Workload and response',headers:['Agent','Open now','Overdue follow-ups','Avg. first attempt (min)','Avg. contact (min)'],
      rows:agents.map(a=>[a.label,a.open,a.overdue,a.attempt??'—',a.contact??'—'])},
    {title:'Meetings by appointment date',headers:['Scheduled','Confirm attendance','Held','Feedback submitted','Missing feedback','No-show','Cancelled'],
      rows:[[m.scheduled,m.unconfirmed,m.held,m.submitted,m.missing,m.noShow,m.cancelled]]},
  ]
}

function quote(value:string|number) {
  const text = String(value)
  const safe = /^[\s\p{Cf}]*[=+@\-＝＋＠－]/u.test(text) || /^[\t\n\r]/.test(text) ? "'"+text : text
  return '"'+safe.replaceAll('"','""')+'"'
}

export function reportCsv(data:ReportData,search:string) {
  const t = data.totals
  return toCsv([
    ['Period',data.month || 'All months',data.zone],
    ['Overall inquiries','Qualified','Accepted handoffs','Won'],
    [t.inquiries,t.qualified,t.handoffs,t.won],
    ...reportTables(data,search).flatMap(table=>[[],[table.title],table.headers,...table.rows]),
  ])
}

export function toCsv(rows:(string|number)[][]) {
  return rows.map(row=>row.map(quote).join(',')).join('\r\n')
}

export type ExportRow = Record<'name'|'phone'|'interest'|'source'|'team'|'stage'|'received',string|null>

export function leadCsv(rows:ExportRow[]) {
  return toCsv([
    ['Contact','Phone','Interest','Source','Group','Stage','Received'],
    ...rows.map(r=>[r.name,r.phone,r.interest,r.source,r.team,r.stage,r.received].map(cell=>cell ?? '')),
  ])
}

export function downloadCsv(filename:string,csv:string) {
  const file = new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'})
  const link = document.createElement('a')
  link.download = filename
  link.href = URL.createObjectURL(file)
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),1000)
}
