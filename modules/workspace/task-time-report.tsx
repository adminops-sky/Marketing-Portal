import Link from 'next/link'
import { Empty } from '@/components/fields'
import { Pagination } from '@/components/pagination'
import { buttonVariants } from '@/components/ui/button'
import { durationReportParams, loadDurationReport, taskTimeDashboard } from './duration-reports'
import { compactDuration, timeFilters, type TimeQuery } from './time-management'
import { TimeReportControls } from './time-report-controls'
import type { requireWorkspace } from './session'
import styles from './operations.module.css'

export async function TaskTimeReport({ ctx,path,query }: {
  ctx:Awaited<ReturnType<typeof requireWorkspace>>;path:string;query:TimeQuery
}) {
  const request = loadDurationReport(ctx,query)
  const response = request ? await request : null
  const report = taskTimeDashboard.safeParse(response?.data)
  const params = durationReportParams(query,ctx.role)
  const logParams = new URLSearchParams(params)
  logParams.delete('report')
  logParams.delete('page')
  return <section className={`panel history ${styles.directory} ${styles.timeLog}`} aria-labelledby="time-log-title">
    <header className={styles.logHeader}>
      <div>
        <h2 id="time-log-title">Task time</h2>
        <p>Totals use saved entries within the selected period.</p>
      </div>
      <Link className={buttonVariants({variant:'outline'})} href={path+'?'+logParams+'#time-log-title'}>View time log</Link>
    </header>
    <TimeReportControls path={path} role={ctx.role} query={query}/>
    {!request ? <p role="alert">Enter valid duration bounds. Use values that convert to whole seconds.</p>
      : !report.success ? <Empty title="Task time unavailable">Reload the page to retry.</Empty>
      : report.data.rows.length ? <>
        <dl className={styles.logStats}>
          <div><dt>Tasks</dt><dd>{report.data.summary.tasks.toLocaleString()}</dd></div>
          <div><dt>Logged</dt><dd>{compactDuration(report.data.summary.seconds)}</dd></div>
          <div><dt>Approved</dt><dd>{compactDuration(report.data.summary.approvedSeconds)}</dd></div>
        </dl>
        <div className={styles.scrollTable} role="region" aria-label="Saved task time" tabIndex={0}>
          <table><thead><tr><th scope="col">Task</th><th scope="col">Entries</th><th scope="col">Logged</th><th scope="col">Approved</th></tr></thead>
            <tbody>{report.data.rows.map(row=><tr key={row.id}><th scope="row"><bdi>{row.title}</bdi></th>
              <td>{row.entries}</td><td>{compactDuration(row.seconds)}</td><td>{compactDuration(row.approvedSeconds)}</td></tr>)}</tbody>
          </table>
        </div>
        <Pagination label="Task time pages" page={timeFilters(query,ctx.role).page} total={report.data.summary.tasks} size={25}
          href={page=>path+'?'+new URLSearchParams({...params,page:String(page)})+'#time-log-title'}/>
      </> : <Empty title="No matching task time">Try another duration, period or review status.</Empty>}
  </section>
}
