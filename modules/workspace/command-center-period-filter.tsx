'use client'

import { CalendarDays } from 'lucide-react'
import Form from 'next/form'
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { DatePicker, formatPickerDate } from '@/components/ui/date-picker'
import { FormSelect } from '@/components/ui/filter-select'
import { activityRangeDays, activityRangeLimit, startOfActivityRange, type ChartPeriod } from './command-center-period'
import styles from './command-center.module.css'

const fields = {
  day: { length: 10, label: 'Date' },
  month: { length: 7, label: 'Month' },
  year: { length: 4, label: 'Year' },
} as const
const units = [
  { value:'day', label:'Day' }, { value:'month', label:'Month' }, { value:'year', label:'Year' },
  { value:'range', label:'Custom range' },
]

function DateControl({ label, name, unit, value, today, onChange }: {
  label:string; name:string; unit:keyof typeof fields; value:string; today:string; onChange:(value:string)=>void
}) {
  const id = useId()
  const display = formatPickerDate(value,unit)
  return <div className="field">
    <label htmlFor={id}>{label}</label>
    <input type="hidden" name={name} value={value.slice(0,fields[unit].length)}/>
    <DatePicker id={id} unit={unit} value={value} today={today} min="1000-01-01" max={today} onSelect={onChange}
      trigger={<Button type="button" aria-label={label+', '+display} variant="outline" className={styles.calendarTrigger}>
        <CalendarDays aria-hidden="true"/><span>{display}</span>
      </Button>}/>
  </div>
}

export function ChartPeriodFilter({ unit, date, end, today, sample = false, preserved }: {
  unit:ChartPeriod; date:string; end?:string; today:string; sample?:boolean; preserved:Record<string,string>
}) {
  const [selected,setSelected] = useState(unit)
  const [value,setValue] = useState(unit==='range' ? (end ?? today) : date)
  const [from,setFrom] = useState(unit==='range' ? date : startOfActivityRange(today))
  const [to,setTo] = useState(end ?? today)
  const range = selected === 'range'
  const error = !range ? '' : from > to ? 'The end date must be on or after the start date.'
    : activityRangeDays(from,to) > activityRangeLimit ? 'Select up to '+activityRangeLimit+' days.' : ''

  return <Form action="" scroll={false} prefetch={false} className={styles.filter} data-range={range || undefined} aria-label="Chart date filter">
    {sample && <input type="hidden" name="sample" value="1"/>}
    {Object.entries(preserved).map(([name, value]) => <input key={name} type="hidden" name={name} value={value}/>)}
    <FormSelect name="period" label="Period" value={selected} options={units} onValueChange={next=>setSelected(next as ChartPeriod)}/>
    {range ? <>
      <DateControl label="From" name="from" unit="day" value={from} today={today} onChange={setFrom}/>
      <DateControl label="To" name="to" unit="day" value={to} today={today} onChange={setTo}/>
    </> : <DateControl label={fields[selected].label} name="date" unit={selected} value={value} today={today} onChange={setValue}/>}
    <Button type="submit" className={styles.periodApply} disabled={!!error}>Apply</Button>
    {error && <p className={styles.rangeError} role="status">{error}</p>}
  </Form>
}
