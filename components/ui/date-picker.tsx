'use client'

import { useContext, useEffect, useId, useRef, useState, type ReactElement, type ReactNode, type RefObject, type SyntheticEvent } from 'react'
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

// The time a day starts with until a person sets one: 10:00, or the next full hour when the day has an earliest time.
function firstTime(day: string, min?: string) {
  if (min?.slice(0, 10) !== day) return '10:00'
  const hour = Number(min.slice(11, 13)) + 1
  return hour > 23 ? '23:59' : String(hour).padStart(2, '0') + ':00'
}

type Limits = { min?: string; max?: string }

/** With `time`, values are YYYY-MM-DDTHH:MM and the calendar stays open so the time can be set too. */
export function DatePicker({ id, trigger, value = '', readValue, today, min, max, time, clear, field, onSelect }: Limits & {
  id?: string
  trigger: ReactElement
  value?: string
  readValue?: () => string
  today?: string
  time?: boolean
  /** Offers to take the date away. A phone has no other way, because a tap in the field opens this calendar. */
  clear?: boolean
  /** The field this calendar belongs to. Typing in it goes on while the calendar is open. */
  field?: RefObject<HTMLElement | null>
  onSelect: (date: string) => void
}) {
  const popup = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState({ value, today: today ?? '' })
  const now = dayOf(current.today)
  const minDay = min?.slice(0, 10), maxDay = max?.slice(0, 10)
  const [day, clock] = current.value.split('T')
  const from = dayOf(minDay), to = dayOf(maxDay)
  const year = now?.getFullYear() ?? 2000
  const canPickToday = current.today && (!minDay || current.today >= minDay) && (!maxDay || current.today <= maxDay)
  const typing = () => document.activeElement?.matches('input') && !!field?.current?.contains(document.activeElement)
  useEffect(() => {
    const box = field?.current
    if (!open || !box || !readValue) return
    const follow = () => setCurrent(old => ({ ...old, value: readValue() }))
    box.addEventListener('input', follow)
    return () => box.removeEventListener('input', follow)
  }, [open, field, readValue])
  function choose(date: string, at = clock || firstTime(date, min)) {
    const next = time ? date + 'T' + at : date
    onSelect(next)
    if (time) setCurrent(old => ({ ...old, value: next }))
    else setOpen(false)
  }

  return <Popover open={open} onOpenChange={(next, { event, reason }) => {
    if (['outside-press', 'focus-out'].includes(reason) && typing() && field?.current?.contains(event.target as Node)) return
    if (next) setCurrent({ value: readValue?.() ?? value, today: today ?? portalWallTime(new Date()).day })
    setOpen(next)
  }}>
    <PopoverTrigger id={id} render={trigger}/>
    <PopoverContent align="end" className="w-auto gap-0 p-0" ref={popup}
      initialFocus={() => typing() ? false : popup.current?.querySelector<HTMLButtonElement>('[data-date][tabindex="0"]') ?? true}>
      <PopoverTitle className="sr-only">Choose date</PopoverTitle>
      <Calendar mode="single" today={now} selected={dayOf(day)} defaultMonth={dayOf(day) ?? (from && now && from > now ? from : now)}
        captionLayout="dropdown" startMonth={from && from.getFullYear() > 1900 ? from : new Date(year - 10, 0)}
        endMonth={to && to.getFullYear() < 9998 ? to : new Date(year + 10, 11)}
        disabled={[...(from ? [{ before: from }] : []), ...(to ? [{ after: to }] : [])]}
        className="[--cell-size:--spacing(9)] pointer-coarse:[--cell-size:min(--spacing(11),calc((100vw-2.5rem)/7))]"
        onSelect={date => { if (date) choose(keyOf(date)) }}/>
      {(canPickToday || time || (clear && day)) && <div className="flex items-center justify-end gap-1 border-t p-1">
        {time && <label className={styles.time}>Time
          <input key={clock ? 'set' : 'empty'} type="time" defaultValue={clock} disabled={!day} onChange={event => { if (event.target.value) choose(day, event.target.value) }}/></label>}
        {clear && day && <Button type="button" size="sm" variant="ghost" className="me-auto" onClick={() => { onSelect('');setOpen(false) }}>Clear</Button>}
        {canPickToday && <Button type="button" size="sm" variant="ghost" onClick={() => choose(current.today)}>Today</Button>}
        {time && <Button type="button" size="sm" onClick={() => setOpen(false)}>Done</Button>}
      </div>}
    </PopoverContent>
  </Popover>
}

/** A date input, with the portal's calendar in place of the browser's. */
export function DateControl({ label, disabled, children, onSelect, ...picker }: Limits & { label: string; disabled?: boolean; time?: boolean; clear?: boolean; readValue: () => string; onSelect: (date: string) => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  function mark() {
    const input = box.current?.querySelector('input')
    if (input) box.current!.dataset.empty = String(!input.value && !input.validity.badInput)
  }
  useEffect(() => {
    mark()
    const form = box.current?.querySelector('input')?.form
    // The fields change after the event.
    const reset = () => setTimeout(mark)
    form?.addEventListener('reset', reset)
    return () => form?.removeEventListener('reset', reset)
  })
  // Safari opens its own calendar when the field is clicked, and a phone already when it is tapped. The portal's calendar takes its place.
  function openCalendar(event: SyntheticEvent<HTMLDivElement>) {
    const input = event.target as HTMLInputElement
    // The end of a scroll cannot be cancelled, and it is no tap.
    if (!input.matches('input') || !event.currentTarget.contains(input) || !event.cancelable) return
    event.preventDefault()
    const button = event.currentTarget.querySelector<HTMLButtonElement>('button[aria-expanded=false]')
    if (!input.readOnly) button?.click()
  }
  return <div className={styles.fieldControl} ref={box} onInput={mark} onBlur={mark} onClick={openCalendar} onTouchEnd={openCalendar}>
    {children}
    <DatePicker {...picker} field={box} onSelect={date => { onSelect(date); mark() }} trigger={<Button className={styles.fieldTrigger} type="button" variant="ghost" size="icon" disabled={disabled}
      aria-label={`Open calendar for ${label.toLowerCase()}`}><CalendarDays aria-hidden="true"/></Button>}/>
  </div>
}

type DateInput = Limits & { required?: boolean; disabled?: boolean; 'aria-invalid'?: boolean } &
  ({ defaultValue?: string; value?: undefined; onValueChange?: undefined } | { value: string; onValueChange: (date: string) => void; defaultValue?: undefined })

export function DatePickerField({ label, name, value, onValueChange, ...input }: DateInput & { label: string; name?: string }) {
  const id = useId()
  const field = useRef<HTMLInputElement>(null)
  const touched = useContext(FormTouched)
  return <div className="field">
    <label htmlFor={id}>{label}</label>
    <DateControl label={label} min={input.min} max={input.max} disabled={input.disabled} clear={!input.required} readValue={() => field.current?.value ?? ''}
      onSelect={date => {
        touched(field.current?.form)
        if (onValueChange) onValueChange(date)
        else if (field.current) field.current.value = date
      }}>
      <input ref={field} id={id} type="date" name={name} {...input} {...(onValueChange && { value, onChange: event => onValueChange(event.target.value) })}/>
    </DateControl>
  </div>
}
