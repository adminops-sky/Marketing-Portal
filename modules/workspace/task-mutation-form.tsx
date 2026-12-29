'use client'

import { Check } from 'lucide-react'
import { useContext, useRef, useState, useTransition, type FormEvent, type ReactNode } from 'react'
import { Notice } from '@/components/fields'
import { FormTouched } from '@/components/ui/form-touched'
import styles from './task-review.module.css'

export function TaskMutationForm({ action, children, className, onSaved, savedNotice, successText, resetOnSave }: {
  action: (form: FormData) => Promise<string>
  children: (pending: boolean) => ReactNode
  className?: string
  onSaved?: () => void
  savedNotice?: string
  successText?: string
  resetOnSave?: boolean
}) {
  const [pending, startSaving] = useTransition()
  const [notice, setNotice] = useState<string>()
  const saving = useRef(false)
  const touched = useContext(FormTouched)

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving.current) return
    saving.current = true
    const form = event.currentTarget
    const fields = new FormData(form)
    setNotice(undefined)
    startSaving(async () => {
      let result: string
      try {
        result = await action(fields)
      } catch {
        result = 'server'
      } finally {
        saving.current = false
      }
      if (result === savedNotice) {
        if (resetOnSave) form.reset()
        touched(form, false)
        onSaved?.()
      }
      setNotice(result)
    })
  }

  return <form className={className} onSubmit={save} aria-busy={pending}>
    {children(pending)}
    {notice && notice === savedNotice && successText ? <p className={styles.formSuccess} role="status"><Check size={16} aria-hidden="true"/>{successText}</p>
      : <Notice code={notice}/>}
  </form>
}
