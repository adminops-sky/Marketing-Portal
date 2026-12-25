import 'server-only'
import type { ReactNode } from 'react'
import dashboard from './command-center.module.css'
import { ChevronDown } from 'lucide-react'
import { Empty } from '@/components/fields'
import { StarRating } from '@/components/star-rating'
import type { MissionControlData } from './mission-control-data'
import { TaskRatingChart } from './task-rating-chart'
import { TaskStatusTrend } from './task-status-trend'
import styles from './task-review.module.css'
import operationsStyles from './operations.module.css'

const formatCount = new Intl.NumberFormat('en')
const formatPercent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 })
const shortDate = new Intl.DateTimeFormat('en',{month:'short',day:'numeric',timeZone:'UTC'})

const statuses = [
  { key:'active', total:'active', label:'Active', color:'var(--task-chart-active)' },
  { key:'review', total:'in_review', label:'In review', color:'var(--primary)' },
  { key:'finished', total:'finished', label:'Approved or completed', color:'var(--task-chart-finished)' },
] as const

export function TaskDistribution({totals}:{totals:Pick<NonNullable<MissionControlData['review']>,'active'|'in_review'|'finished'>}) {
  const total = totals.active + totals.in_review + totals.finished
  return <div className={styles.missionDistribution} data-work-chart={total>0 || undefined}>
    <p className={styles.missionTotal}><strong>{formatCount.format(total)}</strong> {total===1 ? 'task' : 'tasks'}</p>
    {total > 0
      ? <div className={styles.taskDistribution} aria-hidden="true">
        {statuses.filter(status=>totals[status.total]>0).map(({key,total:field,color})=>
          <span key={key} style={{width:(totals[field]/total*100)+'%',background:color}}/>)}
      </div>
      : <p className={styles.missionNote}>No assignments in this scope.</p>}
    <ul className={styles.missionStatusCounts} aria-label="Task status counts and shares">
      {statuses.map(({key,total:field,label,color})=><li key={key}>
        <span className="chart-key" style={{background:color}} aria-hidden="true"/>
        <span>{label}</span>
        <strong>{formatCount.format(totals[field])}</strong>
        <small>{total ? <>
          {formatPercent.format(totals[field]/total)}
          <span className="sr-only"> of {formatCount.format(total)} non-cancelled tasks</span>
        </> : '—'}</small>
      </li>)}
    </ul>
  </div>
}

export function TaskReviewSummary({mine,totals,trend,period,upcoming}:{
  mine:boolean
  totals:MissionControlData['review']
  trend:MissionControlData['trend']
  period:string
  upcoming:ReactNode
}) {
  const hasActivity = trend.some(row=>row.active+row.review+row.finished>0)
  const dates = trend.map(row=>shortDate.format(new Date(row.day+'T12:00:00Z')))

  return <section className={'panel '+styles.missionProgress} aria-label="Task status and ratings">
    {!totals ? <Empty title="Task progress could not load">Refresh the page to try again.</Empty>
      : <>
        <div className={dashboard.activity}>
          <section className={styles.missionTrend} aria-labelledby="mission-trend-title">
            <h3 id="mission-trend-title">Daily task volume</h3>
            <p className={styles.missionNote}>Grouped by creation date and current status</p>
            {hasActivity
              ? <TaskStatusTrend trend={trend} series={statuses}/>
              : <p className={styles.missionNote}>{trend.length ? 'No tasks were created in this period.' : 'Daily activity could not load.'}</p>}
            {trend.length>0 && <details className={styles.missionTrendDetails}>
              <summary><span>Daily task counts</span><ChevronDown size={14} aria-hidden="true"/></summary>
              <div className={styles.missionTableScroll} role="region" aria-label="Daily task counts" tabIndex={0}>
              <table>
                <caption className="sr-only">Tasks created by date and current status</caption>
                <thead><tr>
                  <th scope="col">Created</th>
                  {statuses.map(({key,label})=><th key={key} scope="col">{label}</th>)}
                </tr></thead>
                <tbody>{trend.map((row,index)=><tr key={row.day}>
                  <th scope="row"><time dateTime={row.day}>{dates[index]}</time></th>
                  {statuses.map(({key})=><td key={key}>{formatCount.format(row[key])}</td>)}
                </tr>)}</tbody>
              </table>
              </div>
            </details>}
          </section>
          <div className={styles.summary}>
            <p className={styles.missionNote}>{mine ? 'Your assignments' : 'Visible tasks'} created in {period}</p>
            <TaskDistribution totals={totals}/>
          </div>
          {upcoming}
        </div>
          <div className={operationsStyles.ratings}>
            <div className={operationsStyles.ratingSummary}>
              <h3>Average rating</h3>
              {totals.rated>0 && <small>{formatCount.format(totals.rated)} rated {totals.rated===1 ? 'task' : 'tasks'}</small>}
              {totals.rated ? <StarRating rating={Math.round(totals.rating_points/totals.rated*10)/10}/>
                : <small>No ratings for these assignments.</small>}
            </div>
            {totals.rated>0 && <TaskRatingChart ratings={totals.ratings}/>}
          </div>
      </>}
  </section>
}
