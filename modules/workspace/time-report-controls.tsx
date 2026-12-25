import Link from 'next/link'
import { Download } from 'lucide-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { durationQueryParams } from './duration-filter'
import { LoggedTime } from './logged-time-value'
import { loggedUnit } from './logged-time'
import { DurationFields } from './duration-fields'
import { canViewTeamTime, canReviewTeamTime, kinds, periods, reviewStates, scopes, timeFilters, type TimeQuery } from './time-management'
import { durationReportParams } from './duration-reports'
import styles from './operations.module.css'

export function TimeSummary({summary,display}:{
  summary: {seconds:number;approvedSeconds:number} & ({tasks:number}|{entries:number})
  display: ReturnType<typeof loggedUnit>
}) {
  const {seconds,approvedSeconds}=summary
  const share=seconds>0 ? approvedSeconds/seconds : null
  return <figure className={styles.approval} aria-label="Approved share of logged time" data-work-chart={share!==null || undefined}>
    <dl className={styles.logStats}>
      {'tasks' in summary
        ? <div><dt>Tasks</dt><dd>{summary.tasks.toLocaleString('en')}</dd></div>
        : <div><dt>Entries</dt><dd>{summary.entries.toLocaleString('en')}</dd></div>}
      <div><dt>Logged</dt><dd><LoggedTime seconds={seconds} unit={display}/></dd></div>
      <div><dt>Approved</dt><dd><LoggedTime seconds={approvedSeconds} unit={display}/></dd></div>
      {share!==null && <div><dt>Approved share</dt><dd>{share.toLocaleString('en',{style:'percent',maximumFractionDigits:1})}</dd></div>}
    </dl>
    {share!==null && <div className={styles.approvalTrack} aria-hidden="true">
      <span style={{width:share*100+'%'}}/>
    </div>}
  </figure>
}

export function TimeReportControls({ path, role, query }: { path:string;role:string;query:TimeQuery }) {
  const tasks = query.report==='tasks'
  const filters = timeFilters(query,role)
  const active = durationReportParams(query,role)
  const clear = new URLSearchParams({ scope:filters.scope,period:filters.period,status:filters.status,display:loggedUnit(query.display),
    ...(tasks ? {report:'tasks'} : {kind:filters.kind}) })
  return <form method="get" action={path+'#time-log-title'} className={styles.timeFilters} aria-label="Filter time">
    <input name="display" type="hidden" value={loggedUnit(query.display)}/>
    {tasks && <input name="report" type="hidden" value="tasks"/>}
    {canViewTeamTime(role) && <FormSelect label="Entry scope" name="scope" defaultValue={filters.scope}
      options={Object.entries(scopes).filter(([value])=>value!=='review' || canReviewTeamTime(role)).map(([value,label])=>({
        value,label:value==='visible' && ['owner','admin','md'].includes(role) ? 'Workspace' : label,
      }))}/>}
    <FormSelect label="Period" name="period" defaultValue={filters.period}
      options={Object.entries(periods).map(([value,label])=>({value,label}))}/>
    {!tasks && <FormSelect label="Type" name="kind" defaultValue={filters.kind}
      options={[{value:'all',label:'All work types'},...Object.entries(kinds).map(([value,label])=>({value,label}))]}/>}
    <FormSelect label="Review status" name="status" defaultValue={filters.status}
      options={[{value:'all',label:'All statuses'},...Object.entries(reviewStates).map(([value,label])=>({value,label}))]}/>
    <DurationFields key={JSON.stringify(durationQueryParams(query))} query={query}/>
    <div className={styles.filterActions}>
      <Button type="submit" variant="outline">Apply filters</Button>
      {query.duration && query.duration!=='any' && <Link className={buttonVariants({variant:'ghost'})}
        href={path+'?'+clear+'#time-log-title'}>Clear duration</Link>}
      <Link className={buttonVariants({variant:'ghost'})}
        href={path+'/export?'+new URLSearchParams(active)} prefetch={false}><Download size={16} aria-hidden="true"/>Export CSV</Link>
    </div>
  </form>
}
