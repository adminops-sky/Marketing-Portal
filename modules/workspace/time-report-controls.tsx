import Link from 'next/link'
import { Button, buttonVariants } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { durationQueryParams } from './duration-filter'
import { loggedUnit } from './logged-time'
import { DurationFields } from './duration-fields'
import { canViewTeamTime, canReviewTeamTime, kinds, periods, reviewStates, scopes, timeFilters, type TimeQuery } from './time-management'
import { durationReportParams } from './duration-reports'
import styles from './operations.module.css'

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
      options={Object.entries(scopes).filter(([value])=>value!=='review' || canReviewTeamTime(role)).map(([value,label])=>({value,label}))}/>}
    <FormSelect label="Period" name="period" defaultValue={filters.period}
      options={Object.entries(periods).map(([value,label])=>({value,label}))}/>
    {!tasks && <FormSelect label="Type" name="kind" defaultValue={filters.kind}
      options={[{value:'all',label:'All work types'},...Object.entries(kinds).map(([value,label])=>({value,label}))]}/>}
    <FormSelect label="Review status" name="status" defaultValue={filters.status}
      options={[{value:'all',label:'All statuses'},...Object.entries(reviewStates).map(([value,label])=>({value,label}))]}/>
    <DurationFields key={JSON.stringify(durationQueryParams(query))} query={query}/>
    <Button type="submit" variant="outline">Apply filters</Button>
    {query.duration && query.duration!=='any' && <Link className={buttonVariants({variant:'ghost'})}
      href={path+'?'+clear+'#time-log-title'}>Clear duration</Link>}
    <Link className={buttonVariants({variant:'ghost'})}
      href={path+'/export?'+new URLSearchParams(active)} prefetch={false}>Export CSV</Link>
  </form>
}
