'use client'

import { useId, useRef, useState, useTransition, type ReactNode } from 'react'
import { CalendarDays } from 'lucide-react'
import styles from './command-center.module.css'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { chartPeriodParams } from './command-center-period'
import { changeDashboardRange } from './dashboard-section-action'
import { dashboardSections, sectionLimit, setSectionRange, usualSelection, type DashboardPeriod, type DashboardSection } from './dashboard-range'
import { DateMenu, presetName } from './date-menu'
import { ManagementAdvisor } from './management-advisor'

/** `follow`: the section shows the dates of the page and can differ. `own`: it is the only one on the page with dates. */
export type SectionDates = 'follow'|'own'

export function DashboardRangeSlot({workspace,viewer,section,selection,period,dates,advisor,children}: {
  workspace:string;viewer:string;section:DashboardSection;selection:string;period:DashboardPeriod;dates?:SectionDates
  advisor?:{canConfigure:boolean};children:ReactNode
}) {
  const heading=useId()
  const [title,basis]=dashboardSections[section]
  const [override,setApplied]=useState<{initial:ReactNode;selection:string;period:DashboardPeriod;content:ReactNode}>()
  const applied=override && override.initial===children ? override : {selection,period,content:children}
  const [error,setError]=useState('')
  const generation=useRef(0)
  const [pending,start]=useTransition()
  const differs=dates==='follow' && applied.selection!=='default'

  function change(picked:string) {
    // The last choice wins when an earlier one is still on its way.
    const next=dates==='own' && picked==='month' ? 'default' : picked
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
        setSectionRange(url.searchParams,section,next)
        window.history.replaceState(null,'',url)
        setApplied({initial:children,selection:next,period:result.period,content:result.content})
      } catch {
        if (request===generation.current) setError('Could not load this section. Try again.')
      }
    })
  }

  const params=chartPeriodParams(applied.period)
  return <Card role="region" id={'dashboard-'+section} tabIndex={-1} aria-labelledby={heading}
    className={'gap-0 py-0 '+styles.rangeSection} data-dashboard-section={section}>
    <CardHeader className={'border-b '+styles.rangeBar}>
      <div className={styles.rangeSummary}>
        <CardTitle><h2 id={heading}>{title}</h2></CardTitle>
        <CardDescription>{basis}</CardDescription>
      </div>
      <CardAction className={styles.rangeActions}>
        <span className={styles.rangeDates} aria-live="polite">{differs && <>
          <CalendarDays size={15} aria-hidden="true"/>{presetName(applied.selection,applied.period)}
        </>}</span>
        {differs && <Button type="button" variant="ghost" size="lg" aria-label={'Reset '+title.toLowerCase()+' to the dates of the page'}
          onClick={()=>change('default')}>Reset</Button>}
        {advisor && <ManagementAdvisor key={params.toString()} workspace={workspace} canConfigure={advisor.canConfigure}
          period={applied.period.label} query={Object.fromEntries(params)}/>}
        {dates && <DateMenu label={title+' dates'} follows={dates==='follow'} limit={sectionLimit(section)} pending={pending} period={applied.period}
          selection={dates==='own' && applied.selection==='default' ? usualSelection(applied.period) : applied.selection} onChange={change}/>}
      </CardAction>
      {error && <p role="alert" className="action-error">{error}</p>}
      <p role="status" className="sr-only">{pending && 'Updating '+title.toLowerCase()+'…'}</p>
    </CardHeader>
    <div aria-busy={pending}>{applied.content}</div>
  </Card>
}
