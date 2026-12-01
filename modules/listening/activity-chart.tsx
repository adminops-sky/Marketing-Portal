'use client'

import { formatPortalDate } from '@/lib/portal-time'
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'
import { useState } from 'react'
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart'
import { Empty } from '@/components/fields'
import { Button } from '@/components/ui/button'
import type { ApplicationDatabase } from '@/lib/database'
import styles from './signals.module.css'

type ActivityDay = ApplicationDatabase['public']['Functions']['listening_activity']['Returns'][number]
const config = {
  posts: { label:'Posts', color:'var(--primary)' },
  comments: { label:'Collected comments', color:'var(--activity-secondary)' },
  reactions: { label:'Reactions', color:'var(--primary)' },
  shares: { label:'Shares', color:'var(--activity-secondary)' },
} satisfies ChartConfig

const format = (day: string) => formatPortalDate(day,true)
const count = new Intl.NumberFormat('en')
const compact = new Intl.NumberFormat('en', {notation:'compact'})

export function ActivityChart({ days }: { days: ActivityDay[] }) {
  const [view, setView] = useState<'evidence' | 'engagement'>('evidence')
  const series = view==='evidence' ? ['posts','comments'] as const : ['reactions','shares'] as const
  const totals = series.map(key => {
    const values = days.flatMap(row => row[key] ?? [])
    return { key, total:values.length ? values.reduce((sum, value) => sum+value,0) : null }
  })
  const hasEvidence = days.some(row => row.posts || row.comments)
  const hasMetrics = totals.some(item => item.total !== null)
  return <section className={`panel ${styles.activity}`} aria-labelledby="listening-activity-title">
    <div className={styles.activityHeader}>
      <div><h2 id="listening-activity-title">Listening activity</h2><p>Last 30 days</p></div>
      {hasEvidence && <div className={styles.activityToggle} role="group" aria-label="Chart view">
        <Button type="button" size="sm" variant={view==='evidence'?'secondary':'ghost'} aria-pressed={view==='evidence'} onClick={()=>setView('evidence')}>Evidence</Button>
        <Button type="button" size="sm" variant={view==='engagement'?'secondary':'ghost'} aria-pressed={view==='engagement'} onClick={()=>setView('engagement')}>Engagement</Button>
      </div>}
    </div>
    {hasEvidence ? <>
      <dl className={styles.activityTotals}>{totals.map(({ key, total }) => <div key={key}>
        <dt><span style={{ background:config[key].color }} aria-hidden="true"/>{config[key].label}</dt>
        <dd>{total===null ? <small>Unavailable</small> : count.format(total)}</dd>
      </div>)}</dl>
      {hasMetrics && <ChartContainer config={config} className={styles.activityPlot} aria-label={view==='evidence'?'Posts and comments by date':'Reactions and shares by post collection date'}>
        <BarChart accessibilityLayer data={days} margin={{ top:6, right:8, bottom:0, left:0 }}>
          <CartesianGrid vertical={false} stroke="var(--line)"/>
          <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={10} minTickGap={30} tick={{ fill:"var(--muted-text)" }} tickFormatter={format}/>
          <YAxis width={38} tickLine={false} axisLine={false} allowDecimals={false} tick={{ fill:"var(--muted-text)" }} tickFormatter={n=>compact.format(n)}/>
          <ChartTooltip content={<ChartTooltipContent labelFormatter={value=>format(String(value))}/>}/>
          {series.map(key => <Bar key={key} dataKey={key} fill={`var(--color-${key})`} radius={[2,2,0,0]} isAnimationActive={false}/>)}
        </BarChart>
      </ChartContainer>}
      {view==='engagement' && <p className={styles.activityNote}>Latest reported totals for posts, grouped by collection date. Empty values are unavailable from the provider.</p>}
    </> : <Empty title="No activity in this period">Collect an approved source to see its posts and comments here.</Empty>}
  </section>
}
