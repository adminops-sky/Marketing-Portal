'use client'

import { useActionState } from 'react'
import { Submit } from '@/components/submit'
import { PasswordInput } from '../../login/password-input'
import styles from '../../login/login.module.css'
import { resetPassword } from './actions'

export function PasswordForm({ tokenHash }: { tokenHash: string }) {
  const [state, action] = useActionState(resetPassword, {})
  return <form action={action} className={styles.form}>
    <input type="hidden" name="token_hash" value={tokenHash}/>
    <input type="hidden" name="type" value="recovery"/>
    <div className={styles.field}>
      <label htmlFor="new-password">New password</label>
      <PasswordInput id="new-password" newPassword/>
      <small>Use at least eight characters.</small>
    </div>
    <div className={styles.field}>
      <label htmlFor="confirm-password">Confirm new password</label>
      <PasswordInput id="confirm-password" name="confirm_password" newPassword/>
    </div>
    {state.error && <p className="notice warning" role="alert">{state.error}</p>}
    <div className={styles.submit}><Submit>Set new password</Submit></div>
  </form>
}
