import { Suspense } from 'react'
import { DataTable, TablePanel, type Column } from '@/components/data-table'
import type { TableState } from '@/lib/table-state'
import { LoadFailure } from '@/components/load-failure'
import { ReportsTo } from './reporting-lines'
import Link from 'next/link'
import { z } from 'zod'
import { Empty } from '@/components/fields'
import { buttonVariants } from '@/components/ui/button'
import { durationReportParams, loadDurationReport, taskTimeDashboard, timeTable } from './duration-reports'
import { LoggedTime } from './logged-time-value'
import { LoggedTimeControl } from './logged-time-control'
import { loggedUnit } from './logged-time'
import type { TimeQuery } from './time-management'
import { TimeExport, TimeReportControls, TimeSummary } from './time-report-controls'
import type { requireWorkspace } from './session'
import styles from './operations.module.css'

type TaskTime = z.infer<typeof taskTimeDashboard>['rows'][number]

export function TaskTimeReport({ ctx,query }: {ctx:Awaited<ReturnType<typeof requireWorkspace>>;query:TimeQuery}) {
  const table = timeTable(ctx,query)
  const logParams = new URLSearchParams(durationReportParams(query,ctx.role))
  logParams.delete('report')
  logParams.delete('page')
  return <TablePanel label="Task time">
    <header className={styles.logHeader}>
      <div>
        <h1 id="time-log-title" tabIndex={-1}>Task time</h1>
        <p>Totals use saved entries within the selected period.</p>
        <ReportsTo ctx={ctx}/>
      </div>
      <div className={styles.logTools}>
        <LoggedTimeControl/>
        <Link className={buttonVariants({variant:'outline'})} href={table.path+'?'+logParams+'#time-log-title'}>View time log</Link>
        <TimeExport path={table.path} role={ctx.role} query={query}/>
      </div>
    </header>
    <TimeReportControls table={table} role={ctx.role} query={query}/>
    <Suspense key={table.href({page:String(table.page)})} fallback={<DataTable label="Saved task time" table={table} columns={columns('auto')}/>}>
      <TaskTimeRows request={loadDurationReport(ctx,query)} table={table} display={loggedUnit(query.display)}/>
    </Suspense>
  </TablePanel>
}

async function TaskTimeRows({request,table,display}: {request:ReturnType<typeof loadDurationReport>;table:TableState;display:ReturnType<typeof loggedUnit>}) {
  const response = await request
  const report = taskTimeDashboard.safeParse(response?.data).data
  return <>
    {report && <TimeSummary summary={report.summary} display={display}/>}
    <DataTable label="Saved task time" table={table} columns={columns(display)} rows={report?.rows ?? []} total={report?.summary.tasks}
      failure={!response ? <p role="alert">Enter valid duration bounds. Use values that convert to whole seconds.</p>
        : !report && <LoadFailure what="Task time" from="Task time" error={response.error}/>}
      empty={<Empty title="No matching task time">Try another duration, period or review status.</Empty>}/>
  </>
}

const columns = (display:ReturnType<typeof loggedUnit>):Column<TaskTime>[] => [
  {label:'Task',sort:'title',cell:row=><bdi>{row.title}</bdi>},
  {label:'Entries',sort:'entries',cell:row=>row.entries.toLocaleString('en-GB')},
  {label:'Logged',sort:'seconds',cell:row=><LoggedTime seconds={row.seconds} unit={display}/>},
  {label:'Approved',sort:'approved',cell:row=><LoggedTime seconds={row.approvedSeconds} unit={display}/>},
]
