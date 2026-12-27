export type Counts = {inquiries:number; qualified:number; handoffs:number; won:number}
export type Measure = keyof Counts
export type Money = {currency:string; amount:number}[]
export const breakdowns = {
  source:'Source', campaign:'Campaign', owner:'Agent', team:'Group', stage:'Current stage', pipeline:'Pipeline',
} as const
export type Breakdown = keyof typeof breakdowns
export type AgentRow = {
  label:string; qualified:number; held:number; handoffs:number; won:number
  open:number; overdue:number; attempt:number|null; contact:number|null
}
export type ReportData = {
  zone:string; by:Breakdown; canExport:boolean; money:boolean
  from:string|null; to:string|null; unit:'day'|'week'|'month'
  /** `revenue` is null for someone who may not see revenue. */
  totals:Counts; before:Counts|null; revenue:Money|null
  trend:(Counts & {day:string})[]
  rows:(Counts & {label:string; revenue:Money})[]
  agents?:AgentRow[]
  teams:string[]; sources:string[]; pipelines:{id:string;name:string}[]
  meetings:{scheduled:number; unconfirmed:number; held:number; missing:number; noShow:number; cancelled:number}
}

const number = new Intl.NumberFormat('en-GB')
export const money = (rows:Money) => rows.map(r=>r.currency+' '+number.format(r.amount)).join(' · ')

export function reportTable(data:ReportData):{headers:string[]; rows:(string|number)[][]} {
  if (data.agents) return {
    headers:['Agent','Qualified','Meetings held','Accepted handoffs','Won deals','Open now','Overdue follow-ups','Avg. first attempt (min)','Avg. contact (min)'],
    rows:data.agents.map(a=>[a.label,a.qualified,a.held,a.handoffs,a.won,a.open,a.overdue,a.attempt ?? '—',a.contact ?? '—']),
  }
  return {
    headers:[breakdowns[data.by],'Inquiries','Qualified','Accepted handoffs','Won deals',...(data.money ? ['Won value'] : [])],
    rows:data.rows.map(r=>[r.label,r.inquiries,r.qualified,r.handoffs,r.won,...(data.money ? [money(r.revenue) || '—'] : [])]),
  }
}

// Percentage change, or null when there is nothing to compare with.
export function change(now:number,before:number|undefined) {
  return before ? Math.round((now-before)/before*100) : null
}

function quote(value:string|number) {
  const text = String(value)
  const safe = /^[\s\p{Cf}]*[=+@\-＝＋＠－]/u.test(text) || /^[\t\n\r]/.test(text) ? "'"+text : text
  return '"'+safe.replaceAll('"','""')+'"'
}

export function reportCsv(data:ReportData,filters:string) {
  const {totals:t,meetings:m} = data
  const {headers,rows} = reportTable(data)
  return toCsv([
    ['Period',data.from ?? '',data.to ?? '',data.zone],
    ['Filters',filters],
    ['Inquiries','Qualified','Accepted handoffs','Won deals',...(data.money ? ['Won value'] : [])],
    [t.inquiries,t.qualified,t.handoffs,t.won,...(data.revenue ? [money(data.revenue)] : [])],
    [],headers,...rows,
    [],['Meetings scheduled','Confirm attendance','Held','Missing feedback','No-show','Cancelled'],
    [m.scheduled,m.unconfirmed,m.held,m.missing,m.noShow,m.cancelled],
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
