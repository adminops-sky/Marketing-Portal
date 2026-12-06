'use client'

import { useId, useState } from 'react'
import { CalendarDays } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DatePicker } from '@/components/ui/date-picker'
import { isGoogleDate } from './report-math'
import { formatGoogleDate } from './report-presentation'
import styles from './google.module.css'

export function ReportDateField({ name, label, initialDate, today }: {
  name: string; label: string; initialDate: string; today: string
}) {
  const id = useId()
  const [date, setDate] = useState(initialDate)
  const valid = isGoogleDate(date) && date <= today
  const display = valid ? formatGoogleDate(date) : 'Select date'
  return <div className="field">
    <label htmlFor={id}>{label}</label>
    <input type="hidden" name={name} value={date}/>
    <DatePicker id={id} value={valid ? date : ''} today={today} max={today} onSelect={setDate}
      trigger={<Button type="button" variant="outline" className={styles.dateTrigger}
        aria-label={`${label}, ${display}`} aria-invalid={!valid || undefined}>
        <CalendarDays aria-hidden="true"/><span>{display}</span>
      </Button>}/>
  </div>
}
