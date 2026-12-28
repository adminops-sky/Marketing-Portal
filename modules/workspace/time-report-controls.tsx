import type { CSSProperties } from 'react'
import Link from 'next/link'
import { Download } from 'lucide-react'
import { TableFilters } from '@/components/data-table'
import { buttonVariants } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import type { TableState } from '@/lib/table-state'
import { durationQueryParams } from './duration-filter'
import { LoggedTime } from './logged-time-value'
import { loggedUnit } from './logged-time'
import { DurationFields } from './duration-fields'
import { canViewTeamTime, canReviewTeamTime, kinds, periods, reviewStates, scopes, timeFilters, type TimeQuery } from './time-management'
import type { ClientChoice } from './client-data'
import { durationReportParams } from './duration-reports'
import { ClientFilter } from './work-views'
import styles from './operations.module.css'

export function TimeSummary({summary,display}:{
  summary: {seconds:number;approvedSeconds:number} & ({tasks:number}|{entries:number})
  display: ReturnType<typeof loggedUnit>
}) {
  const {seconds,approvedSeconds}=summary
  const share=seconds>0 ? approvedSeconds/seconds : null
  return <figure className={styles.approval} aria-label="Approved share of logged time" data-work-chart={share!==null || undefined}
    style={{'--approved':(share ?? 0)*100+'%'} as CSSProperties}>
    <dl className={styles.logStats}>
      {'tasks' in summary
        ? <div><dt>Tasks</dt><dd>{summary.tasks.toLocaleString('en')}</dd></div>
        : <div><dt>Entries</dt><dd>{summary.entries.toLocaleString('en')}</dd></div>}
      <div><dt>Logged</dt><dd><LoggedTime seconds={seconds} unit={display}/></dd></div>
      <div><dt>Approved</dt><dd><LoggedTime seconds={approvedSeconds} unit={display}/></dd></div>
      {share!==null && <div><dt>Approved share</dt><dd>{share.toLocaleString('en',{style:'percent',maximumFractionDigits:1})}</dd></div>}
    </dl>
  </figure>
}

export function TimeReportControls({ table, role, query, clients }: { table:TableState;role:string;query:TimeQuery;clients?:ClientChoice[] }) {
  const tasks = query.report==='tasks'
  const filters = timeFilters(query,role)
  return <TableFilters label="Filter time" table={table}>
    {canViewTeamTime(role) && <FormSelect label="Entry scope" name="scope" defaultValue={filters.scope}
      options={Object.entries(scopes).filter(([value])=>value!=='review' || canReviewTeamTime(role)).map(([value,label])=>({
        value,label:value==='visible' && ['owner','admin','md'].includes(role) ? 'Workspace' : label,
      }))}/>}
    {clients && <ClientFilter clients={clients} value={filters.client}/>}
    <FormSelect label="Period" name="period" defaultValue={filters.period}
      options={Object.entries(periods).map(([value,label])=>({value,label}))}/>
    {!tasks && <FormSelect label="Type" name="kind" defaultValue={filters.kind}
      options={[{value:'all',label:'All work types'},...Object.entries(kinds).map(([value,label])=>({value,label}))]}/>}
    <FormSelect label="Review status" name="status" defaultValue={filters.status}
      options={[{value:'all',label:'All statuses'},...Object.entries(reviewStates).map(([value,label])=>({value,label}))]}/>
    {/* The database cannot filter the time of one client by duration. */}
    {!(clients && filters.client) && <DurationFields key={JSON.stringify(durationQueryParams(query))} query={query}/>}
  </TableFilters>
}

export function TimeExport({path,role,query}: {path:string;role:string;query:TimeQuery}) {
  return <Link className={buttonVariants({variant:'outline'})} prefetch={false}
    href={path+'/export?'+new URLSearchParams(durationReportParams(query,role))}><Download size={16} aria-hidden="true"/>Export CSV</Link>
}
