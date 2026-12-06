'use client'

import { Popover } from '@base-ui/react/popover'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { useId, useRef, useState, type KeyboardEvent, type ReactElement } from 'react'
import { portalWallTime } from '@/lib/portal-time'
import { Button } from './button'
import styles from './date-picker.module.css'

type DatePickerUnit = 'day' | 'month' | 'year'

const units = {
  day: { columns: 7, length: 10, label: 'date', current: 'Today', page: 'month' },
  month: { columns: 4, length: 7, label: 'month', current: 'This month', page: 'year' },
  year: { columns: 3, length: 4, label: 'year', current: 'This year', page: '12 years' },
} as const
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const monthFormat = { month: 'long', year: 'numeric' } as const

function dateKey(year: number, month = 1, day = 1) {
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  return date.toISOString().slice(0, 10)
}

export function formatPickerDate(value: string, unit: DatePickerUnit) {
  return formatDate(value, unit === 'year' ? { year: 'numeric' }
    : unit === 'month' ? monthFormat : { ...monthFormat, day: 'numeric' })
}

function formatDate(value: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat('en', { ...options, timeZone: 'UTC' }).format(new Date(value + 'T12:00:00Z'))
}

function Calendar({ unit, value, today, min = '0001-01-01', max = '9999-12-31', onSelect }: {
  unit: DatePickerUnit
  value: string
  today: string
  min?: string
  max?: string
  onSelect: (date: string) => void
}) {
  const initial = value || today
  const start = initial < min ? min : initial > max ? max : initial
  const [view, setView] = useState(start)
  const { columns, length, current, page } = units[unit]
  const [focused, setFocused] = useState(start.slice(0, length))
  const [year, month] = view.split('-').map(Number)
  const firstYear = year - (year - 1) % 12
  const minimum = min.slice(0, length)
  const maximum = max.slice(0, length)
  const enabled = (key: string) => key >= minimum && key <= maximum
  const days = Number(dateKey(year, month + 1, 0).slice(-2))
  const lengthOfPage = unit === 'day' ? days : unit === 'month' ? 12 : Math.min(12, 10000 - firstYear)
  const dates = Array.from({ length: lengthOfPage }, (_, index) => {
    if (unit === 'day') return dateKey(year, month, index + 1)
    if (unit === 'month') return dateKey(year, index + 1).slice(0, length)
    return String(firstYear + index).padStart(4, '0')
  })
  const active = dates.includes(focused) && enabled(focused) ? focused : dates.find(enabled)
  const title = unit === 'day' ? formatPickerDate(view, 'month') : unit === 'month' ? year : `${firstYear}–${Math.min(firstYear + 11, 9999)}`
  const offset = unit === 'day' ? (new Date(dateKey(year, month) + 'T12:00:00Z').getUTCDay() + 6) % 7 : 0
  const firstOfPage = unit === 'day' ? dateKey(year, month) : dateKey(unit === 'month' ? year : firstYear)
  const nextYear = unit === 'year' ? firstYear + 12 : year + 1
  const nextPage = unit === 'day' && (year < 9999 || month < 12) ? dateKey(year, month + 1)
    : unit !== 'day' && nextYear <= 9999 ? dateKey(nextYear) : ''
  const canGoBack = firstOfPage > min
  const canGoForward = Boolean(nextPage && nextPage <= max)

  function move(event: KeyboardEvent<HTMLDivElement>) {
    const element = event.target
    if (!(element instanceof HTMLButtonElement) || !element.dataset.date) return
    const current = dates.indexOf(element.dataset.date)
    const distances: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }
    const index = event.key === 'Home' ? dates.findIndex(enabled) : event.key === 'End' ? dates.findLastIndex(enabled)
      : current + distances[event.key]
    if (Number.isNaN(index)) return
    event.preventDefault()
    const target = dates[index]
    if (target && enabled(target)) {
      event.currentTarget.querySelector<HTMLButtonElement>(`[data-date="${target}"]`)?.focus()
    }
  }

  return <>
    <div className={styles.header}>
      <Button type="button" size="icon" variant="ghost" aria-label={`Previous ${page}`} disabled={!canGoBack}
        onClick={() => setView(unit === 'day' ? dateKey(year, month - 1) : dateKey(unit === 'month' ? year - 1 : firstYear - 12))}>
        <ChevronLeft aria-hidden="true"/>
      </Button>
      <strong aria-live="polite">{title}</strong>
      <Button type="button" size="icon" variant="ghost" aria-label={`Next ${page}`} disabled={!canGoForward}
        onClick={() => setView(nextPage)}><ChevronRight aria-hidden="true"/></Button>
    </div>
    <div className={styles.grid} data-unit={unit} onKeyDown={move}>
      {unit === 'day' && weekdays.map(day => <small key={day} aria-hidden="true">{day}</small>)}
      {Array.from({ length: offset }, (_, index) => <span key={index} aria-hidden="true"/>)}
      {dates.map((key, index) => {
        const date = unit === 'day' ? key : unit === 'month' ? key + '-01' : key + '-01-01'
        const label = unit === 'day' ? index + 1 : unit === 'month' ? formatDate(date, { month: 'short' }) : Number(key)
        return <button type="button" key={key} data-date={key} aria-pressed={key === value.slice(0, length)}
          aria-current={key === today.slice(0, length) ? 'date' : undefined} aria-label={formatPickerDate(date, unit)}
          disabled={!enabled(key)} tabIndex={key === active ? 0 : -1} onFocus={() => setFocused(key)}
          onClick={() => onSelect(date)}>{label}</button>
      })}
    </div>
    {enabled(today.slice(0, length)) && <div className={styles.footer}>
      <Button type="button" size="sm" variant="ghost" onClick={() => onSelect(today)}>{current}</Button>
    </div>}
  </>
}

export function DatePicker({ id, trigger, unit = 'day', value = '', readValue, today, min, max, onSelect }: {
  id?: string
  trigger: ReactElement
  unit?: DatePickerUnit
  value?: string
  readValue?: () => string
  today?: string
  min?: string
  max?: string
  onSelect: (date: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [selection, setSelection] = useState({ value, today: today ?? '' })
  const popup = useRef<HTMLDivElement>(null)

  return <Popover.Root open={open} onOpenChange={next => {
    if (next) {
      const current = readValue?.() ?? value
      setSelection({ value: /^\d{4}-\d{2}-\d{2}$/.test(current) ? current : '', today: today ?? portalWallTime(new Date()).day })
    }
    setOpen(next)
  }}>
    <Popover.Trigger id={id} render={trigger}/>
    <Popover.Portal>
      <Popover.Positioner sideOffset={6} collisionPadding={12} align="end" className="menu-positioner">
        <Popover.Popup className={'menu-popup ' + styles.popup} ref={popup}
          initialFocus={() => popup.current?.querySelector<HTMLButtonElement>('[data-date][tabindex="0"]') ?? true}>
          <Popover.Title className="sr-only">Choose {units[unit].label}</Popover.Title>
          {selection.today && <Calendar key={unit + selection.value + selection.today}
            unit={unit} value={selection.value} today={selection.today} min={min} max={max}
            onSelect={date => { onSelect(date); setOpen(false) }}/>}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>
}

export function DatePickerField({ label, name, defaultValue, min, max, required }: {
  label: string
  name: string
  defaultValue?: string
  min?: string
  max?: string
  required?: boolean
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  return <div className="field">
    <label htmlFor={id}>{label}</label>
    <div className={styles.fieldControl}>
      <input ref={input} id={id} type="date" name={name} defaultValue={defaultValue} min={min} max={max} required={required}/>
      <DatePicker min={min} max={max} readValue={() => input.current?.value ?? ''}
        trigger={<Button className={styles.fieldTrigger} type="button" variant="ghost" size="icon"
          aria-label={`Open calendar for ${label.toLowerCase()}`}><CalendarDays aria-hidden="true"/></Button>}
        onSelect={date => { if (input.current) input.current.value = date }}/>
    </div>
  </div>
}
