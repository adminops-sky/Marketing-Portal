import { filterQuery, type Filter, type FilterKey } from './filters.ts'

export type Counts = {inquiries:number; qualified:number; handoffs:number; won:number}
export type Measure = keyof Counts
export type Money = {currency:string; amount:number}[]
export const breakdowns = {campaign:'Campaign', source:'Source', team:'Team', stage:'Current stage', pipeline:'Pipeline'} as const
export type Breakdown = keyof typeof breakdowns
export type Steps = {new:number; contacted:number; qualified:number; won:number; lost:number}
export type WorkRow = {
  /** Null for a team, and for leads without an owner. */
  id:string|null; label:string; calls:number; answered:number; held:number; qualified:number; handoffs:number; won:number
  open:number; overdue:number; attempt:number|null; contact:number|null
}
type Speed = {attempt:number|null; contact:number|null}
export type ReportData = {
  zone:string; by:Breakdown; canExport:boolean; money:boolean
  from:string|null; to:string|null; unit:'day'|'week'|'month'
  /** `revenue` is null for someone who may not see revenue. */
  totals:Counts; before:Counts|null; revenue:Money|null
  /** The leads that arrived in the period, as they are now. */
  funnel:{now:Steps; before:Steps|null}
  /** Average working minutes after a person got the lead. */
  speed:Speed & {before:Speed}
  /** Open deals are the ones open now. `value` is what they are worth, `average` is per won deal. */
  deals:{open:number; lost:number; before:{lost:number}|null; value:Money|null; average:Money|null; reasons:{reason:string;count:number}[]}
  /** By team for a role that sees no leads. */
  work:{by:'person'|'team'; rows:WorkRow[]}
  trend:(Counts & {day:string})[]
  rows:(Counts & {label:string; revenue:Money})[]
  teams:string[]; sources:string[]; pipelines:{id:string;name:string}[]
  meetings:{scheduled:number; unconfirmed:number; held:number; missing:number; noShow:number; cancelled:number}
}

const number = new Intl.NumberFormat('en-GB')
export const money = (rows:Money) => rows.map(r=>r.currency+' '+number.format(r.amount)).join(' · ')
const percent = (part:number,whole:number) => whole ? Math.round(part/whole*100) : null
/** Won deals among all deals that ended. */
export const closingRate = (won:number,lost:number) => percent(won,won+lost)
export const share = (value:number|null) => value==null ? '—' : value+'%'
/** "45 min", "3 h 20 min" */
export function workingTime(minutes:number|null) {
  if (minutes==null) return '—'
  const total=Math.round(minutes)
  return total<60 ? total+' min' : Math.floor(total/60)+' h'+(total%60 ? ' '+total%60+' min' : '')
}

/** From new to won, with the share of leads that each step loses. */
export function reportSteps(steps:Steps) {
  const order=[['new','New'],['contacted','Contacted'],['qualified','Qualified'],['won','Won']] as const
  return order.map(([key,label],i)=>{
    const before=i ? steps[order[i-1][0]] : 0
    return {key,label,count:steps[key],drop:before ? Math.max(0,100-Math.round(steps[key]/before*100)) : null}
  })
}

/** The list behind a number: the same filters, and the same period on the date that the number counts. */
export function reportLink(root:string,{period='last30',team,source,pipeline}:Filter,page:'leads'|'deals',extra:Filter={},dated?:FilterKey) {
  return root+'/crm/'+page+filterQuery({team,source,pipeline,...(dated && period!=='all' && {[dated]:period}),...extra})
}

export function reportTable(data:ReportData):{headers:string[]; rows:(string|number)[][]} {
  return {
    headers:[breakdowns[data.by],'Inquiries','Qualified','Accepted handoffs','Won deals',...(data.money ? ['Won value'] : [])],
    rows:data.rows.map(r=>[r.label,r.inquiries,r.qualified,r.handoffs,r.won,...(data.money ? [money(r.revenue) || '—'] : [])]),
  }
}

export const workHeaders=['Calls','Answered','Meetings held','Late follow-ups','Open now','Qualified','Accepted handoffs','Won deals','First attempt','First contact']
export const workCells=(r:WorkRow)=>[r.calls,share(percent(r.answered,r.calls)),r.held,r.overdue,r.open,r.qualified,r.handoffs,r.won,workingTime(r.attempt),workingTime(r.contact)]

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
  const {totals:t,meetings:m,funnel:{now:f},speed,deals,work} = data
  const {headers,rows} = reportTable(data)
  return toCsv([
    ['Period',data.from ?? '',data.to ?? '',data.zone],
    ['Filters',filters],
    ['Inquiries','Qualified','Accepted handoffs','Won deals',...(data.money ? ['Won value'] : [])],
    [t.inquiries,t.qualified,t.handoffs,t.won,...(data.revenue ? [money(data.revenue)] : [])],
    [],['Leads of this period','Contacted','Qualified','Won','Lost'],[f.new,f.contacted,f.qualified,f.won,f.lost],
    [],['First attempt (working minutes)','First contact (working minutes)'],[speed.attempt ?? '—',speed.contact ?? '—'],
    [],['Open deals','Won deals','Lost deals','Closing rate',...(data.money ? ['Open value','Average value'] : [])],
    [deals.open,t.won,deals.lost,share(closingRate(t.won,deals.lost)),...(data.money ? [money(deals.value ?? []),money(deals.average ?? [])] : [])],
    [],['Reason lost','Deals'],...deals.reasons.map(r=>[r.reason,r.count]),
    [],[work.by==='person' ? 'Person' : 'Team',...workHeaders],...work.rows.map(r=>[r.label,...workCells(r)]),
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
