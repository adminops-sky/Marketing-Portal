'use client'

import { useRef, useState, type ReactNode } from 'react'
import { Submit } from '@/components/submit'
import { StarRatingInput } from '@/components/star-rating'
import styles from './operations.module.css'

export function TimeBulkReview({ action, formFields, children }: {
  action: (form: FormData) => void | Promise<void>
  formFields: ReactNode
  children: ReactNode
}) {
  const form = useRef<HTMLFormElement>(null)
  const [selected,setSelected] = useState(0)

  return <div onChange={event=>{
    if (event.target instanceof HTMLInputElement && event.target.name==='entries' && event.target.form===form.current) {
      setSelected(form.current ? new FormData(form.current).getAll('entries').length : 0)
    }
  }}>
    <form id="time-bulk" ref={form} className={styles.bulkBar} action={action} onReset={()=>setSelected(0)}>
      {formFields}
      <p role="status">{selected ? selected+' selected' : 'Select pending entries to approve'}</p>
      <fieldset disabled={!selected} aria-label="Bulk approval">
        <StarRatingInput label="Bulk rating"/>
        <Submit>Approve selection</Submit>
      </fieldset>
    </form>
    {children}
  </div>
}
