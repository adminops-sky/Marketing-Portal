import { Star } from 'lucide-react'
import styles from './star-rating.module.css'

const stars = [1, 2, 3, 4, 5]

export function StarRatingInput({ label = 'Rating', name = 'stars', rating }: {
  label?: string
  name?: string
  rating?: number | null
}) {
  return <fieldset className={styles.input}>
    <legend>{label}</legend>
    <div className={styles.choices}>{stars.map(value => <label key={value}>
      <input type="radio" name={name} value={value} required defaultChecked={rating === value}/>
      <Star size={18} aria-hidden="true"/>
      <span className="sr-only">{value} {value === 1 ? 'star' : 'stars'}</span>
    </label>)}</div>
  </fieldset>
}

export function StarRating({ rating }: { rating: number }) {
  return <span className={styles.rating} role="img" aria-label={rating+' out of 5 stars'}>
    {stars.map(value => <Star size={13} key={value} data-filled={value <= Math.round(rating)} aria-hidden="true"/>)}
    <span aria-hidden="true">{rating}/5</span>
  </span>
}
