'use client'

import { useId, useRef, useState, useTransition, type FormEvent, type ReactNode } from 'react'
import { CalendarDays } from 'lucide-react'
import styles from './command-center.module.css'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/fields'
import { changeDashboardRange } from './dashboard-section-action'
import { dashboardPresets, dashboardSections, sectionParam, type DashboardPeriod, type DashboardSection } from './dashboard-range'
import { activityRangeDays, activityRangeLimit, reportingDays } from './command-center-period'

const presetOptions=Object.entries(dashboardPresets).map(([value,label])=>({value,label}))

export function DashboardRangeSlot({workspace,viewer,section,selection,period,children}: {
  workspace:string;viewer:string;section:DashboardSection;selection:string;period:DashboardPeriod;children:ReactNode
}) {
  const heading=useId()
  const hint=useId()
  const [title,basis]=dashboardSections[section]
  const [override,setApplied]=useState<{initial:ReactNode;selection:string;period:DashboardPeriod;content:ReactNode}>()
  const applied=override && override.initial===children ? override : {selection,period,content:children}
  const [preset,setPreset]=useState(selection.startsWith('custom:') ? 'custom' : selection)
  const [from,setFrom]=useState(()=>reportingDays(period).from_day)
  const [to,setTo]=useState(()=>reportingDays(period).to_day)
  const [error,setError]=useState('')
  const generation=useRef(0)
  const [pending,start]=useTransition()
  const invalid=preset==='custom' && (!from || !to || from>to || to>applied.period.today ||
    activityRangeDays(from,to)>activityRangeLimit)

  function selectPreset(next:string) {
    if (next==='custom' && preset!=='custom') {
      const days=reportingDays(applied.period)
      setFrom(days.from_day)
      setTo(days.to_day)
    }
    setError('')
    setPreset(next)
  }

  function change(next:string) {
    // Sections can render their own failure, so Apply must retry even for the same range.
    const request=++generation.current
    setError('')
    start(async()=>{
      try {
        const result=await changeDashboardRange(workspace,viewer,section,next,window.location.search)
        if (request!==generation.current) return
        if ('error' in result) {
          setError(result.error ?? 'Could not load this section. Try again.')
          return
        }
        const url=new URL(window.location.href)
        if (next==='default') url.searchParams.delete(sectionParam(section))
        else url.searchParams.set(sectionParam(section),next)
        if (section==='task-analytics') url.searchParams.delete('taskPage')
        window.history.replaceState(null,'',url)
        setApplied({initial:children,selection:next,period:result.period,content:result.content})
      } catch {
        if (request===generation.current) setError('Could not load this section. Try again.')
      }
    })
  }

  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!invalid && !pending) change(preset==='custom' ? 'custom:'+from+':'+to : preset)
  }

  const active=applied.selection!=='default'
  const titleRow=<h2 aria-labelledby={heading} className="flex flex-wrap items-center gap-x-3 gap-y-1">
    <span id={heading} className="text-base font-semibold">{title}</span>
    <span className={styles.rangeDates} aria-live="polite">
      <CalendarDays size={15} aria-hidden="true"/>
      {applied.period.label} · Cairo
    </span>
  </h2>
  return <section id={'dashboard-'+section} tabIndex={-1} aria-labelledby={heading}
    className={styles.rangeSection} data-dashboard-section={section}>
    <header className={styles.rangeBar}>
      <div className={styles.rangeSummary}>
        {titleRow}
        <p id={hint} className="text-xs text-muted-foreground">{basis}</p>
      </div>
      <form onSubmit={submit} aria-label={title+' dates'} className={styles.rangeForm}>
        <FormSelect label={title+' preset'} hideLabel aria-describedby={hint} value={preset} disabled={pending}
          options={presetOptions} onValueChange={selectPreset}/>
        {preset==='custom' && <div className={styles.rangeFields}>
          <Field label="From"><Input type="date" required disabled={pending} value={from} max={applied.period.today}
            aria-invalid={invalid} onChange={event=>setFrom(event.target.value)}/></Field>
          <Field label="Through"><Input type="date" required disabled={pending} value={to} min={from} max={applied.period.today}
            aria-invalid={invalid} onChange={event=>setTo(event.target.value)}/></Field>
        </div>}
        <div className="flex items-center gap-1">
          <Button type="submit" variant="outline" className="min-h-9" disabled={invalid || pending}>Apply</Button>
          {active && <Button type="button" variant="ghost" className="min-h-9" disabled={pending}
            onClick={()=>{setPreset('default');change('default')}}>Reset</Button>}
        </div>
      </form>
      {invalid && <p role="status" className={styles.rangeMessage}>{!from || !to?'Choose both dates.':from>to?
        'The end date must be on or after the start date.':to>applied.period.today?'Choose today or an earlier date.':'Choose up to 93 days.'}</p>}
      {error && <p role="alert" className={styles.rangeMessage}>{error}</p>}
      {pending && <p role="status" className={styles.rangeMessage}>Updating {title.toLowerCase()}…</p>}
    </header>
    <div aria-busy={pending}>{applied.content}</div>
  </section>
}
