import { StarRating } from '@/components/star-rating'
import { AssigneeProgressChart, type AssigneeProgressRow } from './assignee-progress-chart'
import { TaskDistribution } from './task-review-summary'
import styles from './task-review.module.css'

export function TaskProgress({ rows, mine, person }: { rows:AssigneeProgressRow[]; mine:boolean; person?:string }) {
  const totals = rows.reduce((total,row)=>({
    active:total.active+row.active, review:total.review+row.in_review, finished:total.finished+row.finished,
    rated:total.rated+row.rated, points:total.points+row.rating_points,
  }),{active:0,review:0,finished:0,rated:0,points:0})

  return <section className={`panel ${styles.progress}`} aria-label={mine ? 'My task progress' : 'Team task progress'}>
    <div className={styles.summary}>
      <div className={styles.assignmentSummary}>
        <p>{mine ? 'My assignments' : person ? 'Selected assignments' : 'Team assignments'} · All dates</p>
        {totals.rated > 0 && <p>Average rating <StarRating rating={Math.round(totals.points/totals.rated*10)/10}/></p>}
      </div>
      <TaskDistribution totals={{active:totals.active,in_review:totals.review,finished:totals.finished}}/>
    </div>
    {!mine && rows.length>0 && <>
      <h2 className="border-t px-4 pt-3 text-sm font-semibold">Progress by assignee</h2>
      <AssigneeProgressChart key={person??'team'} rows={rows} person={person}/>
    </>}
  </section>
}
