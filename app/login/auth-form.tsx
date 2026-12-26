'use client'

import { useActionState, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { CircleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { checkAuthForm, type AuthFormName, type AuthState } from '@/lib/auth-forms'
import { connectionLost } from '@/lib/connection-lost'
import { PasswordInput } from './password-input'

export type AuthField = {
  id: string
  name: string
  label: string
  kind: 'email' | 'password' | 'new-password' | 'code'
  hint?: string
  aside?: ReactNode
}

export function AuthForm({ form, action, fields, submit, working, done, children }: {
  form: AuthFormName
  action: (state: AuthState, form: FormData) => Promise<AuthState>
  fields: AuthField[]
  submit: string
  working: string
  /** Replaces the form once the action reports `done`. */
  done?: ReactNode
  children?: ReactNode
}) {
  const [state, run, pending] = useActionState<AuthState, FormData>((previous, form) => action(previous, form)
    .catch(error => ({ message: connectionLost(error), email: form.get('email')?.toString() })), {})
  // Problems found in the browser replace the last server answer until the next one arrives.
  const [checked, setChecked] = useState<{ answer: AuthState; fields: NonNullable<AuthState['fields']> }>()
  const problems = checked?.answer === state ? checked.fields : state.fields ?? {}
  const element = useRef<HTMLFormElement>(null)

  useEffect(() => {
    if (state.toast) toast.error(state.toast)
    if (!state.toast && !state.message && !state.fields) return
    // The fields were disabled while sending, which dropped the keyboard focus.
    const inputs = element.current?.querySelectorAll<HTMLInputElement>('input:not([type=hidden])')
    ;(element.current?.querySelector<HTMLElement>('[aria-invalid=true]') ?? inputs?.[inputs.length - 1])?.focus()
  }, [state])

  function submitForm(event: FormEvent<HTMLFormElement>) {
    const result = checkAuthForm(form, new FormData(event.currentTarget))
    setChecked({ answer: state, fields: result.state?.fields ?? {} })
    if (!result.state) return
    event.preventDefault()
    const first = fields.find(field => result.state.fields?.[field.name])
    if (first) document.getElementById(first.id)?.focus()
  }

  if (state.done && done) return done
  return <form ref={element} action={run} noValidate onSubmit={submitForm} aria-busy={pending}>
    {children}
    <FieldSet disabled={pending} className="gap-0">
      <FieldGroup className="gap-5">
        {state.message && !pending && <Alert variant="destructive"><CircleAlert aria-hidden="true"/>
          <AlertDescription>{state.message}</AlertDescription></Alert>}
        {fields.map(({ id, name, label, kind, hint, aside }) => {
          const problem = problems[name]
          const describedBy = problem ? id + '-error' : hint && id + '-hint'
          const shared = {
            id, name, required: true, 'aria-invalid': Boolean(problem), 'aria-describedby': describedBy,
            onChange: () => { if (problem) setChecked({ answer: state, fields: { ...problems, [name]: undefined } }) },
          }
          return <Field key={id} data-invalid={Boolean(problem)}>
            <div className="flex items-baseline justify-between gap-3"><FieldLabel htmlFor={id} className="text-sm">{label}</FieldLabel>{aside}</div>
            {kind === 'password' || kind === 'new-password'
              ? <PasswordInput {...shared} label={label.toLowerCase()} newPassword={kind === 'new-password'}/>
              : <Input {...shared} className="h-11 text-base md:text-sm" maxLength={kind === 'email' ? 254 : 64} spellCheck={false} autoCapitalize="none"
                type={kind === 'email' ? 'email' : 'text'} autoComplete={kind === 'email' ? 'email' : 'off'}
                defaultValue={kind === 'email' ? state.email : undefined}/>}
            {hint && !problem && <FieldDescription id={id + '-hint'}>{hint}</FieldDescription>}
            <FieldError id={id + '-error'}>{problem}</FieldError>
          </Field>
        })}
        <Button type="submit" className="h-11 w-full text-sm" disabled={pending}>
          {pending && <Spinner aria-hidden="true"/>}{pending ? working : submit}
        </Button>
      </FieldGroup>
    </FieldSet>
  </form>
}
