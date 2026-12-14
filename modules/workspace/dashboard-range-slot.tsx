'use client'

import { useId, useRef, useState, useTransition, type FormEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/fields'
import { changeDashboardRange } from './dashboard-section-action'
import { dashboardPresets, dashboardSections, sectionParam, type DashboardPeriod, type DashboardSection } from './dashboard-range'

export function DashboardRangeSlot({workspace,viewer,section,selection,period,children}: {
  workspace:string;viewer:string;section:DashboardSection;selection:string;period:DashboardPeriod;children:ReactNode
}) {
  const heading=useId()
  const [title,basis]=dashboardSections[section]
  const [override,setApplied]=useState<{initial:ReactNode;selection:string;period:DashboardPeriod;content:ReactNode}>()
  const applied=override && override.initial===children ? override : {selection,period,content:children}
  const [preset,setPreset]=useState(selection.startsWith('custom:') ? 'custom' : selection)
  const [from,setFrom]=useState(period.date)
  const [to,setTo]=useState(period.end ?? period.today)
  const [error,setError]=useState('')
  const generation=useRef(0)
  const [pending,start]=useTransition()
  const invalid=preset==='custom' && (!from || !to || from>to || to>applied.period.today)

  function change(next:string) {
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
        window.history.replaceState(null,'',url)
        setApplied({initial:children,selection:next,period:result.period,content:result.content})
      } catch {
        if (request===generation.current) setError('Could not load this section. Try again.')
      }
    })
  }

  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!invalid) change(preset==='custom' ? 'custom:'+from+':'+to : preset)
  }

  return <section aria-labelledby={heading} className="min-w-0 rounded-lg border border-border" data-dashboard-section={section}>
    <header className="grid gap-2.5 border-b border-border px-3 py-3 sm:px-4">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <h2 id={heading} className="text-sm font-medium">{title} date range</h2>
        <span className="text-sm text-muted-foreground" aria-live="polite">{applied.period.label} · Cairo</span>
      </div>
      <p className="text-xs text-muted-foreground">{basis}</p>
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2.5">
        <FormSelect label={title+' preset'} hideLabel value={preset}
          options={Object.entries(dashboardPresets).map(([value,label])=>({value,label}))} onValueChange={setPreset}/>
        {preset==='custom' && <>
          <Field label="From"><Input type="date" required value={from} max={applied.period.today} onChange={event=>setFrom(event.target.value)}/></Field>
          <Field label="Through"><Input type="date" required value={to} min={from} max={applied.period.today} onChange={event=>setTo(event.target.value)}/></Field>
        </>}
        <Button type="submit" variant="outline" size="sm" disabled={invalid}>Apply</Button>
        {applied.selection!=='default' && <Button type="button" variant="ghost" size="sm" onClick={()=>{setPreset('default');change('default')}}>Reset</Button>}
      </form>
      {invalid && <p role="status" className="text-sm">Choose an end date on or after the start date, up to today.</p>}
      {error && <p role="alert" className="text-sm">{error}</p>}
      {pending && <p role="status" className="text-sm text-muted-foreground">Updating {title.toLowerCase()}…</p>}
    </header>
    <div aria-busy={pending}>{applied.content}</div>
  </section>
}
