// Filters live in the address, so a list can be bookmarked, shared or saved. crm_find checks every value again.
export const dateRanges = {
  received:'Received', assigned:'Assigned', activity:'Had activity', meeting:'Meeting date', qualified:'Qualified',
} as const
export const dealRanges = { expected:'Expected close', closed:'Closed' } as const
const keys = ['q','team','pipeline','stage','source','owner','state','view','reason','month','quiet','period','by','sort',
  ...Object.keys(dateRanges),...Object.keys(dealRanges)] as FilterKey[]
export type FilterKey = 'q'|'team'|'pipeline'|'stage'|'source'|'owner'|'state'|'view'|'reason'|'month'|'quiet'|'period'|'by'|'sort'
  | keyof typeof dateRanges | keyof typeof dealRanges
export type Filter = Partial<Record<FilterKey,string>>

export const viewLabels = {
  all:'All', overdue:'Overdue', new:'New today', followups:'Follow-ups', meetings:'Meetings',
  unassigned:'Unassigned', transfers:'Transfers', reviews:'Qualification reviews',
  attempt:'First attempt', contact:'Successful contact', untouched:'Untouched', untouched_me:'Untouched by me',
  no_next:'No next action', missing:'Missing info', whatsapp:'WhatsApp pending', attendance:'Attendance', feedback:'Feedback',
} as const
export type View = keyof typeof viewLabels
export const sortLabels:Record<string,string> = {
  '':'Newest first', oldest:'Oldest first', assigned:'Assigned recently', assigned_oldest:'Assigned longest ago',
}
export const stateLabels:Record<string,string> = {open:'Open',won:'Won',lost:'Lost',handoff:'Handed off'}

export function readFilter(query:Record<string,string|string[]|undefined>):Filter {
  return Object.fromEntries(keys.flatMap(key=>{
    const value=query[key]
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
    return [key,data.has(key+'.from') ? (from || to ? from+'..'+to : '') : text(key)]
  })))
}

export const periods:Record<string,string> = {
  today:'Today', yesterday:'Yesterday', last7:'Last 7 days', last30:'Last 30 days', month:'This month',
  lastmonth:'Last month', year:'This year', next7:'Next 7 days',
}

const day=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})
function date(value:string) {
  const at=Date.parse(value)
  return Number.isNaN(at) ? value : day.format(at)
}
export function describeRange(value:string) {
  if (Object.hasOwn(periods,value)) return periods[value].toLowerCase()
  const [from,to]=value.split('..')
  return from===to ? date(from) : from && to ? date(from)+' – '+date(to) : from ? 'from '+date(from) : 'until '+date(to)
}
