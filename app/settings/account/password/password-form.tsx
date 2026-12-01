'use client'

import Link from 'next/link'
import { useActionState } from 'react'
import { Button, buttonVariants } from '@/components/ui/button'
import { PasswordInput } from '../../../login/password-input'
import styles from '../../../login/login.module.css'
import { changePassword } from './actions'

const errorId = 'change-password-error'

export function ChangePasswordForm({ back }: { back: string }) {
  const [state, action, pending] = useActionState(changePassword, {})
  const error = pending ? undefined : state.error
  const field = error ? state.field : undefined

  return <>
    <div role="status">
      {state.success && <p className={`notice success ${styles.notice}`}>Your password has been changed.</p>}
    </div>
    {state.success ? <div className="mt-5">
      <Link className={buttonVariants({ size: 'lg' })} href={back}>Done</Link>
    </div> : <form className={styles.form} action={action}>
      <div className={styles.field}>
        <div className={styles.fieldHeading}>
          <label htmlFor="current-password">Current password</label>
          <Link className="quiet-link" href="/auth/forgot-password">Forgot password?</Link>
        </div>
        <PasswordInput id="current-password" name="current_password" label="current password" minLength={1}
          aria-invalid={field === 'current_password'} aria-describedby={field === 'current_password' ? errorId : undefined}/>
      </div>
      <div className={styles.field}>
        <label htmlFor="new-password">New password</label>
        <PasswordInput id="new-password" label="new password" newPassword aria-invalid={field === 'password'}
          aria-describedby={field === 'password' ? `password-length ${errorId}` : 'password-length'}/>
        <small id="password-length">Use at least eight characters.</small>
      </div>
      <div className={styles.field}>
        <label htmlFor="confirm-password">Confirm new password</label>
        <PasswordInput id="confirm-password" name="confirm_password" label="password confirmation" newPassword
          aria-invalid={field === 'confirm_password'} aria-describedby={field === 'confirm_password' ? errorId : undefined}/>
      </div>
      {error && <p id={errorId} role="alert" className="notice warning mb-0">{error}</p>}
      <div className="form-actions" aria-busy={pending}>
        <Button type="submit" size="lg" disabled={pending}>{pending ? 'Changing password…' : 'Change password'}</Button>
        <Link className={buttonVariants({ variant: 'outline', size: 'lg' })} href={back}>Cancel</Link>
      </div>
    </form>}
  </>
}
