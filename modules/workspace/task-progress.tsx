import { StarRating } from '@/components/star-rating'
import { AssigneeProgressDetails, type AssigneeProgressRow } from './assignee-progress-chart'
import styles from './task-review.module.css'

export function TaskProgress({ rows, mine, person }: { rows:AssigneeProgressRow[]; mine:boolean; person?:string }) {
  const scoped = rows.filter(row=>!person || row.assignee===person)
  const totals = scoped.reduce((total,row)=>({
    active:total.active+row.active, review:total.review+row.in_review, finished:total.finished+row.finished,
    rated:total.rated+row.rated, points:total.points+row.rating_points,
  }),{active:0,review:0,finished:0,rated:0,points:0})

  return <section className={`panel ${styles.progress}`} aria-label={mine ? 'My task progress' : 'Team task progress'}>
    <dl className={styles.totals}>
      <div><dt>Active</dt><dd>{totals.active}</dd></div>
      <div><dt>In review</dt><dd>{totals.review}</dd></div>
      <div><dt>Approved or completed</dt><dd>{totals.finished}</dd></div>
      {totals.rated > 0 && <div><dt>Average rating</dt><dd><StarRating rating={Math.round(totals.points/totals.rated*10)/10}/></dd></div>}
    </dl>
    {!mine && scoped.length > 0 && <AssigneeProgressDetails key={person??'team'} rows={scoped} person={person}/>}
  </section>
}
