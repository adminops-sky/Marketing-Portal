import styles from './operations.module.css'

const formatCount = new Intl.NumberFormat('en')

export function TaskRatingChart({ ratings }: { ratings:number[] }) {
  const maximum = Math.max(1,...ratings)
  return <ol className={styles.ratingBars} aria-label="Rated tasks by score">
    {ratings.map((count,index)=>({count,score:index+1})).reverse().map(({count,score})=>
      <li key={score}>
        <span>{score} {score===1?'star':'stars'}</span>
        <meter max={maximum} value={count} aria-hidden="true"/>
        <strong>{formatCount.format(count)}</strong>
      </li>
    )}
  </ol>
}
