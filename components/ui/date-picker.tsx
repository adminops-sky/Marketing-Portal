'use client'

import { useContext, useId, useRef, useState, type ReactElement } from 'react'
import { CalendarDays } from 'lucide-react'
import { portalWallTime } from '@/lib/portal-time'
import { Button } from './button'
import { FormTouched } from './form-touched'
import { Calendar } from './calendar'
import styles from './date-picker.module.css'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from './popover'

// The calendar works in browser dates. Dates in this app are plain YYYY-MM-DD, so only the parts are read.
function dayOf(key: string | undefined) {
  if (!key || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return undefined
  const [year, month, day] = key.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  date.setFullYear(year)
  return date
}

function keyOf(date: Date) {
  return [String(date.getFullYear()).padStart(4, '0'), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

export function DatePicker({ id, trigger, value = '', readValue, today, min, max, onSelect }: {
  id?: string
  trigger: ReactElement
  value?: string
  readValue?: () => string
  today?: string
  min?: string
  max?: string
  onSelect: (date: string) => void
}) {
  const popup = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState({ value, today: today ?? '' })
  const now = dayOf(current.today)
  const from = dayOf(min), to = dayOf(max)
  const year = now?.getFullYear() ?? 2000
  const canPickToday = current.today && (!min || current.today >= min) && (!max || current.today <= max)
  function choose(date: string) {
    onSelect(date)
    setOpen(false)
  }

  return <Popover open={open} onOpenChange={next => {
    if (next) setCurrent({ value: readValue?.() ?? value, today: today ?? portalWallTime(new Date()).day })
    setOpen(next)
  }}>
    <PopoverTrigger id={id} render={trigger}/>
    <PopoverContent align="end" className="w-auto gap-0 p-0" ref={popup}
      initialFocus={() => popup.current?.querySelector<HTMLButtonElement>('[data-date][tabindex="0"]') ?? true}>
      <PopoverTitle className="sr-only">Choose date</PopoverTitle>
      <Calendar mode="single" today={now} selected={dayOf(current.value)} defaultMonth={dayOf(current.value) ?? now}
        captionLayout="dropdown" startMonth={from && from.getFullYear() > 1900 ? from : new Date(year - 10, 0)}
        endMonth={to && to.getFullYear() < 9998 ? to : new Date(year + 10, 11)}
        disabled={[...(from ? [{ before: from }] : []), ...(to ? [{ after: to }] : [])]}
        className="[--cell-size:--spacing(9)] pointer-coarse:[--cell-size:--spacing(11)]"
        onSelect={date => { if (date) choose(keyOf(date)) }}/>
      {canPickToday && <div className="flex justify-end border-t p-1">
        <Button type="button" size="sm" variant="ghost" onClick={() => choose(current.today)}>Today</Button>
      </div>}
    </PopoverContent>
  </Popover>
}

type DateInput = { min?: string; max?: string; required?: boolean; disabled?: boolean; 'aria-invalid'?: boolean } &
  ({ defaultValue?: string; value?: undefined; onValueChange?: undefined } | { value: string; onValueChange: (date: string) => void; defaultValue?: undefined })

export function DatePickerField({ label, name, value, onValueChange, ...input }: DateInput & { label: string; name?: string }) {
  const id = useId()
  const field = useRef<HTMLInputElement>(null)
  const touched = useContext(FormTouched)
  return <div className="field">
    <label htmlFor={id}>{label}</label>
    <div className={styles.fieldControl}>
      <input ref={field} id={id} type="date" name={name} {...input} {...(onValueChange && { value, onChange: event => onValueChange(event.target.value) })}/>
      <DatePicker min={input.min} max={input.max} readValue={() => field.current?.value ?? ''}
        trigger={<Button className={styles.fieldTrigger} type="button" variant="ghost" size="icon" disabled={input.disabled}
          aria-label={`Open calendar for ${label.toLowerCase()}`}><CalendarDays aria-hidden="true"/></Button>}
        onSelect={date => {
          touched()
          if (onValueChange) onValueChange(date)
          else if (field.current) field.current.value = date
        }}/>
    </div>
  </div>
}
