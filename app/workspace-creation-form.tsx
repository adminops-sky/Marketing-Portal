'use client'

import { useRef, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useFormAction } from '@/hooks/use-form-action'
import { createWorkspace } from './auth/actions'
import styles from './workspace-creation.module.css'

export function WorkspaceCreationForm() {
  const field = useRef<HTMLInputElement>(null)
  const [name, setName] = useState('')
  const [invalid, setInvalid] = useState(false)
  const [showServerError, setShowServerError] = useState(true)
  const [state, action, pending] = useFormAction(createWorkspace, {})
  const fieldError = invalid ? 'Enter a workspace name.' : showServerError && !pending ? state.fieldError : undefined

  return <form action={action} noValidate className={styles.form} onSubmit={event => {
    if (!name.trim()) {
      event.preventDefault()
      setInvalid(true)
      field.current?.focus()
    } else {
      setShowServerError(true)
    }
  }}>
    <div className={styles.field}>
      <label htmlFor="create-workspace-name">Workspace name</label>
      <Input ref={field} id="create-workspace-name" name="name" value={name} required maxLength={100}
        autoComplete="organization" readOnly={pending} aria-invalid={fieldError ? true : undefined}
        aria-describedby={fieldError ? 'create-workspace-error' : undefined}
        onChange={event => {
          setName(event.target.value)
          setInvalid(false)
          setShowServerError(false)
        }} />
      {fieldError && <p className={styles.formError} id="create-workspace-error" role="alert">{fieldError}</p>}
    </div>
    {showServerError && !pending && !fieldError && state.error && <p className={styles.formError} role="alert">{state.error}</p>}
    <Button type="submit" className={styles.submit} size="lg" disabled={pending}>
      {pending ? 'Creating workspace…' : <>Create workspace <ArrowRight aria-hidden="true" /></>}
    </Button>
  </form>
}
