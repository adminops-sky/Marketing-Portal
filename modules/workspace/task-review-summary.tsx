import 'server-only'
import { Empty } from '@/components/fields'
import { StarRating } from '@/components/star-rating'
import { isPersonalTaskRole } from './contracts'
import type { requireWorkspace } from './session'
import { TaskRatingChart } from './task-rating-chart'
import styles from './operations.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
const formatCount = new Intl.NumberFormat('en')

export async function loadTaskReviewSummary(ctx: Context) {
  const mine = isPersonalTaskRole(ctx.role)
  const { data, error } = await ctx.db.rpc('task_review_analytics',{wid:ctx.workspace.id,only_mine:mine}).single()
  return {mine,totals:error ? null : data}
}

export function TaskReviewSummary({ mine, totals }: Awaited<ReturnType<typeof loadTaskReviewSummary>>) {
  const total = totals ? totals.active + totals.in_review + totals.finished : 0
  const statusRows = totals ? [
    { title: 'Active', value: totals.active },
    { title: 'In review', value: totals.in_review },
    { title: 'Approved or completed', value: totals.finished },
  ] : []

  return <section className={'panel '+styles.reviewPanel} aria-labelledby="operations-review-title">
    <header className={'panel-header '+styles.reviewHeader}>
      <div>
        <h2 id="operations-review-title">Task progress</h2>
        <p>{mine ? 'Tasks assigned to you' : 'Tasks you can access'} across all dates.</p>
      </div>
      {total>0 && <span className={styles.reviewCount}>{formatCount.format(total)} {total===1 ? 'task' : 'tasks'}</span>}
    </header>
    {!totals ? <Empty title="Task review unavailable">Refresh the page to try again.</Empty>
      : !total ? <Empty title="No tasks to show">{mine
        ? 'Task status and ratings will appear here when work is assigned to you.'
        : 'Task status and ratings will appear here when tasks are available to you.'}</Empty>
      : <>
        <ul className={styles.reviewChart} aria-label="Current task status" role="list">
          {statusRows.map(({title,value})=><li className={styles.reviewBarRow} key={title}>
            <span>{title}</span>
            <strong>{formatCount.format(value)}</strong>
            <progress aria-hidden="true" className={styles.reviewBar} data-review={title==='In review' || undefined}
              value={value} max={total}/>
          </li>)}
        </ul>
        <div className={styles.ratingSummary}>
          <strong>Average task rating</strong>
          {totals.rated ? <span className={styles.ratingValue}>
            <StarRating rating={Math.round(totals.rating_points/totals.rated*10)/10}/>
            <small>{formatCount.format(totals.rated)} rated {totals.rated===1 ? 'task' : 'tasks'}</small>
          </span> : <small>No ratings yet</small>}
        </div>
        {totals.rated>0 && <TaskRatingChart ratings={totals.ratings}/>}
      </>}
  </section>
}
