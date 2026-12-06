import styles from './task-chart-tooltip.module.css'

type TaskChartTooltipGroup = {
  label: string
  color: string
  count: number
  titles?: readonly string[]
  intervalCount?: number
}

export function mergeTaskChartTitles(current: string[], next?: readonly string[]) {
  if (!next?.length || current.length >= 4) return current
  return [...current, ...next.slice(0, 4 - current.length)]
}

export function TaskChartTooltip({heading, groups, empty = 'No tasks at this point.', interval = false}: {
  heading: string
  groups: TaskChartTooltipGroup[]
  empty?: string
  interval?: boolean
}) {
  const active = groups.filter(group => group.count > 0)
  const changed = active.filter(group => (group.intervalCount ?? group.count) > 0)
  const display = (changed.length ? changed : active).slice(0, 8)
  const titleLimit = Math.min(4, Math.max(1, Math.floor(8 / (display.length || 1))))

  return <div className={'overlay-surface '+styles.tooltip} role="status">
    <strong className={styles.heading}>{heading}</strong>
    {display.map(({label,color,count,titles,intervalCount},groupIndex) => {
      const preview = titles?.slice(0, titleLimit) ?? []
      const remaining = (intervalCount ?? count) - preview.length
      return <div key={groupIndex} className={styles.group}>
        <div className={styles.series}>
          <span className="chart-key" style={{background:color}} aria-hidden="true"/>
          <bdi>{label}</bdi><strong>{count.toLocaleString('en')}{interval && ' total'}</strong>
        </div>
        {preview.length > 0 && <ul>{preview.map((title,index) => <li key={index}><bdi>{title}</bdi></li>)}</ul>}
        {remaining > 0 && <small>{preview.length ? '+'+remaining+' more' : `${remaining} ${remaining===1?'task':'tasks'} without a title preview`}</small>}
      </div>
    })}
    {(changed.length || active.length) > display.length && <small>+{(changed.length || active.length)-display.length} more series</small>}
    {(!active.length || (interval && !changed.length)) && <p>{empty}</p>}
  </div>
}
