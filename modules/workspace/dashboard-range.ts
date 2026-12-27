import { activityRangeDays, activityRangeLimit, chartPeriod, type PeriodQuery } from './command-center-period.ts'

export const dashboardSections = {
  'team-totals':['Team totals','Signals use the selected dates. Open tasks, team, client and project counts are current.'],
  'member-progress':['Member progress','Compare task activity across the team or inspect one member. Due next lists all open tasks.'],
  'task-analytics':['Task analytics','Tasks created and stopped time entries recorded in this range.'],
  'listening-analytics':['Social listening analytics','Signals by collection date. Assigned sources and provider sync reflect current state.'],
  'team-performance':['Team performance','Assignments by creation date and time by work start. Overdue and in review are current. Targets use scheduled weeks.'],
  'client-accounts':['Client accounts','Current client assignments, tasks by creation and time by work start.'],
  'assigned-projects':['Assigned projects','Current projects and tasks created in the selected range.'],
  'management-advisor':['Management advisor','Recorded task history and backlog at the selected cutoff.'],
  'personal-totals':['Your dashboard totals','All totals are current.'],
  'listening-activity':['Listening activity','Signals by collection date.'],
  'work-queue':['Work queue','All open tasks, earliest due first.'],
  'task-review':['Task progress','Tasks by creation date, grouped by current status and recorded ratings.'],
  'mission-review':['Task progress','Tasks by creation date, grouped by current status and recorded ratings. Due next lists all open tasks.'],
} as const
/** These show how things stand now, so they have no dates to choose. */
export const currentSections:readonly string[]=['personal-totals','work-queue']

export type DashboardSection = keyof typeof dashboardSections
export const dashboardGroups:Record<DashboardSection,string>={
  'team-totals':'Team', 'member-progress':'Team', 'team-performance':'Team',
  'task-analytics':'Workload', 'management-advisor':'Workload',
  'client-accounts':'Clients and projects', 'assigned-projects':'Clients and projects',
  'listening-analytics':'Listening',
  'personal-totals':'My work', 'work-queue':'My work', 'task-review':'My work',
  'listening-activity':'Insights', 'mission-review':'Delivery',
}

export type DashboardPeriod = ReturnType<typeof chartPeriod>
export const dashboardPresets = {
  default:'Default range',today:'Today',yesterday:'Yesterday',week:'This week',month:'This month',last7:'Last 7 days',
  last30:'Last 30 days',previousMonth:'Previous month',custom:'Custom range',
} as const

export function sectionParam(section:DashboardSection) {
  return 'range-'+section
}

// The daily mission and personal listening RPCs accept 366 days. The
// management RPCs have a separate, shorter limit.
export function sectionLimit(section:DashboardSection) {
  return ['mission-review','task-review','work-queue','personal-totals','listening-activity'].includes(section) ? 366 : activityRangeLimit
}

export function setSectionRange(params:URLSearchParams,section:DashboardSection,next:string) {
  if (next==='default') params.delete(sectionParam(section))
  else params.set(sectionParam(section),next)
  if (section==='task-analytics') params.delete('taskPage')
}

function offset(day:string,days:number) {
  return new Date(Date.parse(day)+days*86_400_000).toISOString().slice(0,10)
}

export function sectionPeriod(section:DashboardSection,selection:string,query:PeriodQuery):DashboardPeriod|null {
  const limit=sectionLimit(section)
  const legacy=chartPeriod(query,limit)
  const {today}=legacy
  const range=(from:string,to:string)=>chartPeriod({period:'range',from,to},limit)
  if (selection==='default') return section==='listening-activity' ? range(offset(today,-6),today) : legacy
  if (selection==='today') return chartPeriod({period:'day',date:today})
  if (selection==='yesterday') return chartPeriod({period:'day',date:offset(today,-1)})
  if (selection==='month') return chartPeriod({period:'month',date:today})
  if (selection==='previousMonth') return chartPeriod({period:'month',date:offset(today.slice(0,7)+'-01',-1)})
  if (selection==='week') return range(offset(today,-(new Date(today).getUTCDay()+6)%7),today)
  if (selection==='last7' || selection==='last30') return range(offset(today,selection==='last7' ? -6 : -29),today)
  const custom=/^custom:(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2})$/.exec(selection)
  if (!custom) return null
  const [,from,to]=custom
  if (from>to || to>today || activityRangeDays(from,to)>limit) return null
  const parsed=range(from,to)
  return parsed.unit==='range' && parsed.date===from && parsed.end===to ? parsed : null
}

export function taskAnalyticsSearch(value:unknown) {
  return typeof value==='string' ? value.trim().slice(0,80) : ''
}

export function initialSectionPeriod(section:DashboardSection,query:PeriodQuery) {
  const key=query[sectionParam(section)]
  const selection=typeof key==='string' ? key : 'default'
  const period=sectionPeriod(section,selection,query)
  return period ? {period,selection} : {period:sectionPeriod(section,'default',query)!,selection:'default'}
}

export function dashboardQuery(query:PeriodQuery) {
  return new URLSearchParams(Object.entries(query).flatMap(([key,value])=>
    typeof value==='string' && (['period','date','from','to'].includes(key) ||
      (key.startsWith('range-') && Object.hasOwn(dashboardSections,key.slice(6)))) ? [[key,value]] : []))
}
