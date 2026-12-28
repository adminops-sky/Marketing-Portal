import { pageSizes } from '../../lib/page-size.ts'
import { dayText } from '../../lib/portal-time.ts'

// Filters live in the address, so a list can be bookmarked, shared or saved. crm_find checks every value again.
export const dateRanges = {
  assigned:'Assignment range', last:'Last action range', activity:'Activity range', received:'Creation Date Range',
  meeting:'Meeting Date Range', feedback:'Meeting Feedbacks Date Range', sourced:'Source Date Range',
} as const
export const dealRanges = { qualified:'Qualified', expected:'Expected close', closed:'Closed' } as const
const keys = ['q','team','pipeline','stage','source','owner','state','view','reason','month','on','quiet','period','by','sort',
  'interest','previous','creator','campaign','from','due','has','size','tag','rating','sourced_by','as','deal','client',
  ...Object.keys(dateRanges),...Object.keys(dealRanges)] as FilterKey[]
export type FilterKey = 'q'|'team'|'pipeline'|'stage'|'source'|'owner'|'state'|'view'|'reason'|'month'|'quiet'|'period'|'by'|'sort'
  | 'on'|'interest'|'previous'|'creator'|'campaign'|'from'|'due'|'has'|'size'|'tag'|'rating'|'sourced_by'|'as'|'deal'|'client'
  | keyof typeof dateRanges | keyof typeof dealRanges
export type Filter = Partial<Record<FilterKey,string>>

export const viewLabels = {
  all:'All', new:'New today', late:'Late follow-ups', followups:'Follow-ups today', meetings:'Meetings today', high:'High risk', medium:'Medium risk',
  unassigned:'Without Assignment', transfers:'Transfers', reviews:'Qualification reviews',
  attempt:'Not called yet', contact:'Without contact', untouched:'Untouched', untouched_me:'Untouched by ME',
  no_next:'No Next Action', missing:'Missing info', whatsapp:'WhatsApp pending', attendance:'Attendance', feedback:'Feedback',
} as const
export type View = keyof typeof viewLabels
export const sortLabels:Record<string,string> = {
  '':'Newest first', oldest:'Oldest first', risk:'Highest risk first', assigned:'Assigned recently', assigned_oldest:'Assigned longest ago',
}
export const stateLabels:Record<string,string> = {open:'Open',won:'Won',lost:'Lost',handoff:'Handed off',deleted:'Deleted'}
export const ratingLabels:Record<string,string> = {hot:'Hot',qualified:'Qualified',warm:'Warm',not_qualified:'Not qualified',cold:'Cold'}

export const dueLabels:Record<string,string> = {
  late:'Late/Delay', today:'Todays', tomorrow:'Tomorrows', upcoming:'Upcoming', completed:'Completed',
}
// "has" holds any number of these, separated by commas. A lead must match all of them.
export const flagLabels:Record<string,string> = {
  meeting:'Has Meeting', no_meeting:'Has No Meeting', deals:'Has Deals', no_deals:'Has No Deals',
  meeting_scheduled:'Has Scheduled Meeting', meeting_done:'Has Done Meeting', meeting_canceled:'Has Canceled Meeting',
  late:'Has Late ToDos', whatsapp:'With Whatsapp Message', no_whatsapp:'No Whatsapp Message', unanswered:'Never Answered', contacted:'Contacted', qualified:'Qualified',
}

/** Choices that say how a list is drawn, not which leads it holds. */
export const display:readonly FilterKey[] = ['as','month','on','sort','size']

/** Why a short number may find nothing: only your own leads can be found by part of their number. */
export const shortNumber=(term='')=>/^[+\d ()-]*\d[+\d ()-]*$/.test(term) && term.replace(/\D/g,'').length<9
  ? 'To find someone else’s lead by phone, enter at least 9 digits of the number.' : ''

export function readFilter(query:Record<string,string|string[]|undefined>):Filter {
  return Object.fromEntries(keys.flatMap(key=>{
    const value=query[key]
    if (key==='view' && !Object.hasOwn(viewLabels,String(value))) return []
    if (key==='size' && !pageSizes.some(size=>String(size)===value)) return []
    if (key==='client' && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(String(value))) return []
    if (key==='as' && value!=='board' && value!=='meetings') return []
    // shortcut: a choice of many long tags is cut at 200 characters, like every value. Send tag ids if teams need more.
    return typeof value==='string' && value.trim() ? [[key,value.trim().slice(0,200)]] : []
  }))
}

export function filterQuery(filter:Filter,page=0,lead?:string) {
  const params=new URLSearchParams()
  for (const key of keys) if (filter[key]) params.set(key,filter[key])
  if (page>0) params.set('p',String(page))
  if (lead) params.set('lead',lead)
  return params.size ? '?'+params : ''
}

// Custom date pairs arrive as "received.from" and "received.to".
export function formFilter(data:FormData):Filter {
  const text=(name:string)=>String(data.get(name) ?? '').trim()
  return readFilter(Object.fromEntries(keys.map(key=>{
    const [from,to]=[text(key+'.from'),text(key+'.to')]
    return [key,data.has(key+'.from') ? (from || to ? from+'..'+to : '') : data.getAll(key).join(',')]
  })))
}

export const periods:Record<string,string> = {
  today:'Today', yesterday:'Yesterday', last7:'Last 7 days', last30:'Last 30 days', month:'This month',
  lastmonth:'Last month', year:'This year', next7:'Next 7 days',
}

function date(value:string) {
  const at=Date.parse(value)
  return Number.isNaN(at) ? value : dayText(at,'UTC')
}
export function describeRange(value:string) {
  if (Object.hasOwn(periods,value)) return periods[value].toLowerCase()
  const [from,to]=value.split('..')
  return from===to ? date(from) : from && to ? date(from)+' – '+date(to) : from ? 'from '+date(from) : 'until '+date(to)
}
