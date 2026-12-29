'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useRef, useState, useTransition } from 'react'
import { CalendarDays, Check, ChevronDown } from 'lucide-react'
import { PendingLine } from '@/components/pending-link'
import { Button, buttonVariants } from '@/components/ui/button'
import { DatePickerField } from '@/components/ui/date-picker'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuRadioItemIndicator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { activityRangeDays, reportingDays } from './command-center-period'
import { dashboardPresets, setPageRange, type DashboardPeriod } from './dashboard-range'
import styles from './command-center.module.css'

const presets=Object.entries(dashboardPresets)
export const presetName=(selection:string,period:DashboardPeriod)=>
  selection!=='custom' && Object.hasOwn(dashboardPresets,selection) ? dashboardPresets[selection as keyof typeof dashboardPresets] : period.label

/** One menu of periods. A choice applies at once, and only a custom range has its own button.
    With `follows`, the first choice is the period of the page and the button just says Dates. */
export function DateMenu({label,selection,period,limit,follows,pending,onChange}:{
  label:string;selection:string;period:DashboardPeriod;limit:number;follows?:boolean;pending:boolean;onChange:(selection:string)=>void
}) {
  const [custom,setCustom]=useState<{from:string;to:string}>()
  const trigger=useRef<HTMLButtonElement>(null)
  const fields=useRef<HTMLFormElement>(null)
  const toFields=useRef(false)
  const name=presetName(selection,period)

  function pick(next:string) {
    toFields.current=next==='custom'
    if (next!=='custom') {
      setCustom(undefined)
      onChange(next)
      return
    }
    const {from_day,to_day}=reportingDays(period)
    setCustom({from:from_day,to:to_day})
  }
  function close() {
    setCustom(undefined)
    trigger.current?.focus()
  }

  const problem=custom && (!custom.from || !custom.to ? 'Choose both dates.'
    : custom.from>custom.to ? 'The end date must be on or after the start date.'
    : custom.to>period.today ? 'Choose today or an earlier date.'
    : activityRangeDays(custom.from,custom.to)>limit ? 'Choose up to '+limit+' days.' : '')
  return <>
    <DropdownMenu onOpenChange={open=>{if (open) toFields.current=false}}>
      <DropdownMenuTrigger ref={trigger} aria-label={follows ? label : label+': '+name+(name===period.label ? '' : ', '+period.label)}
        className={buttonVariants({variant:follows ? 'ghost' : 'outline',size:'lg'})+' '+styles.dateMenu}>
        <CalendarDays aria-hidden="true"/>{follows ? 'Dates' : <>{name}<ChevronDown aria-hidden="true"/></>}<PendingLine pending={pending}/>
      </DropdownMenuTrigger>
      <DropdownMenuContent finalFocus={()=>(toFields.current && fields.current?.querySelector('input')) || true}>
        <DropdownMenuRadioGroup value={selection.startsWith('custom:') ? 'custom' : selection} aria-label={label}>
          {[...(follows ? [['default','Same as the page']] : []),...presets].map(([value,text])=>
            <DropdownMenuRadioItem key={value} value={value} closeOnClick className="menu-item" onClick={()=>pick(value)}>
              <span className="menu-item-label">{value==='custom' ? text+'…' : text}</span>
              <DropdownMenuRadioItemIndicator><Check size={15} aria-hidden="true"/></DropdownMenuRadioItemIndicator>
            </DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
    {custom && <form ref={fields} aria-label={label+': custom range'} className={styles.customRange} onSubmit={event=>{
      event.preventDefault()
      if (problem) return
      onChange('custom:'+custom.from+':'+custom.to)
      close()
    }}>
      <DatePickerField label="From" required value={custom.from} max={period.today} aria-invalid={!!problem} onValueChange={from=>setCustom({...custom,from})}/>
      <DatePickerField label="Through" required value={custom.to} min={custom.from} max={period.today} aria-invalid={!!problem} onValueChange={to=>setCustom({...custom,to})}/>
      <div>
        <Button type="submit" size="lg" disabled={!!problem}>Apply</Button>
        <Button type="button" variant="ghost" size="lg" onClick={close}>Cancel</Button>
      </div>
      <p role="status">{problem}</p>
    </form>}
  </>
}

/** The dates of every section. Sections that had their own follow the page again. */
export function PageDates({selection,period,limit}:{selection:string;period:DashboardPeriod;limit:number}) {
  const router=useRouter()
  const path=usePathname()
  const [pending,start]=useTransition()
  return <>
    <DateMenu label="Dates" {...{selection,period,limit,pending}} onChange={next=>{
      const params=new URLSearchParams(window.location.search)
      setPageRange(params,next)
      start(()=>router.push(path+(params.size ? '?'+params : ''),{scroll:false}))
    }}/>
    <span className="sr-only" role="status">{pending ? 'Updating every section…' : ''}</span>
  </>
}
