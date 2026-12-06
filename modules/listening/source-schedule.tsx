'use client'

import { useState, type ReactNode } from 'react'
import { CalendarClock, ChevronDown } from 'lucide-react'
import { Field } from '@/components/fields'
import { Submit } from '@/components/submit'
import { DatePickerField } from '@/components/ui/date-picker'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import styles from './signals.module.css'

const cadences = [
  { value:'interval', label:'At intervals' },
  { value:'daily', label:'Every day' },
  { value:'once', label:'One time' },
] as const

export function SourceSchedule({ action, source, mode, minutes, time, date, active, summary }: {
  action: (data: FormData) => Promise<void>
  source: string
  mode: 'interval' | 'daily' | 'once'
  minutes: number
  time: string
  date: string
  active: boolean
  summary: ReactNode
}) {
  const [cadence, setCadence] = useState<string>(mode)
  return <details className={styles.schedule}>
    <summary className={styles.scheduleTrigger}>
      <CalendarClock size={17} aria-hidden="true"/>
      <span><strong>{active ? 'Edit schedule' : 'Set schedule'}</strong>{summary && <small>{summary}</small>}</span>
      <ChevronDown size={15} aria-hidden="true"/>
    </summary>
    <form action={action} className={styles.scheduleForm}>
      <input type="hidden" name="source" value={source}/>
      <div className={styles.scheduleFields}>
        <FormSelect label="Frequency" name="cadence" options={cadences} value={cadence} onValueChange={setCadence}/>
        {cadence==='interval'
          ? <Field label="Minutes between runs"><Input type="number" name="minutes" defaultValue={minutes} min={5} max={1440} required/></Field>
          : <>
            {cadence==='once' && <DatePickerField label="Date" name="date" defaultValue={date} required/>}
            <Field label="Time"><Input type="time" name="time" defaultValue={time} required/></Field>
          </>}
      </div>
      <div className={styles.scheduleActions}>
        <Submit name="intent" value="save">Save schedule</Submit>
        {active && <Submit secondary name="intent" value="pause" formNoValidate>Pause schedule</Submit>}
      </div>
    </form>
  </details>
}
