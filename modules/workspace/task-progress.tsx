import Link from 'next/link'
import { ChevronDown } from 'lucide-react'
import { StarRating } from '@/components/star-rating'
import { ProfileAvatar } from './profile-avatar-image'
import styles from './task-review.module.css'

type ProgressRow = {
  assignee: string | null
  name: string
  detail?: string
  photoUrl?: string
  profile?: string
  tasks?: string
  active: number
  in_review: number
  finished: number
  rating_points: number
  rated: number
}

export function TaskProgress({ rows, mine, person }: { rows:ProgressRow[]; mine:boolean; person?:string }) {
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
    {!mine && scoped.length > 0 && <details className={styles.breakdown} suppressHydrationWarning open={Boolean(person) || undefined}>
      <summary><span>Progress by assignee</span><ChevronDown size={16} aria-hidden="true"/></summary>
      <div className={styles.progressTable} role="region" tabIndex={0} aria-label="Assignee progress">
        <table>
          <thead><tr><th scope="col">Assignee</th><th scope="col">Active</th><th scope="col">In review</th>
            <th scope="col">Finished</th><th scope="col">Rating</th><th scope="col" className={styles.progressActions}><span className="sr-only">Tasks</span></th></tr></thead>
          <tbody>{scoped.map(row=><tr key={row.assignee ?? 'unassigned'}>
            <th scope="row"><div className={styles.member}>
              {row.assignee && <ProfileAvatar initial={row.name} photoUrl={row.photoUrl} size={28}/>}
              <div>{row.profile ? <Link className="quiet-link" href={row.profile}><bdi>{row.name}</bdi><span className="sr-only"> profile</span></Link>
                : <bdi>{row.name}</bdi>}
              {row.detail && <small>{row.detail}</small>}
              {row.tasks && !person && <Link className={styles.mobileRowLink} href={row.tasks}>View tasks<span className="sr-only"> for {row.name}</span></Link>}</div>
            </div></th>
            <td>{row.active}</td><td>{row.in_review}</td><td>{row.finished}</td>
            <td>{row.rated ? <StarRating rating={Math.round(row.rating_points/row.rated*10)/10}/> : '—'}</td>
            <td className={styles.progressActions}>{row.tasks && !person && <Link className={styles.rowLink} href={row.tasks}>View tasks<span className="sr-only"> for {row.name}</span></Link>}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </details>}
  </section>
}
