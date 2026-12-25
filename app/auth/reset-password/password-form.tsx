'use client'

import { useActionState, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Submit } from '@/components/submit'
import { PasswordInput } from '../../login/password-input'
import styles from '../../login/login.module.css'
import { resetPassword } from './actions'

import { AuthLayout } from '../../login/auth-layout'

// Default Supabase recovery emails return a fragment. Keep it out of server
// URLs, analytics, browser history and the active portal session.
const subscribe=()=>()=>{}
export function RecoveryRedirect({children}:{children:ReactNode}) {
  const hydrated=useSyncExternalStore(subscribe,()=>true,()=>false)
  return hydrated ? <RecoveryFragment>{children}</RecoveryFragment> : children
}

function RecoveryFragment({children}:{children:ReactNode}) {
  const [token]=useState(()=>{
    const params=new URLSearchParams(location.hash.slice(1))
    const value=params.get('refresh_token')
    if (params.getAll('type').length===1 && params.get('type')==='recovery' &&
      params.getAll('refresh_token').length===1 && value && /^[A-Za-z0-9_-]{12,512}$/.test(value)) return value
  })
  useEffect(()=>{
    if (location.hash) history.replaceState(history.state,'',location.pathname+location.search)
  },[])
  if (!token) return children
  return <AuthLayout title="Set a new password" description="Confirm the email address where you received the reset link.">
    <PasswordForm refresh={token}/>
  </AuthLayout>
}

export function PasswordForm({ tokenHash,refresh }: { tokenHash?: string; refresh?:string }) {
  const [state, action] = useActionState(resetPassword, {})
  return <form action={action} className={styles.form}>
    {refresh ? <>
      <input type="hidden" name="refresh_token" value={refresh}/>
      <div className={styles.field}><label htmlFor="reset-email">Account email</label>
        <input id="reset-email" type="email" name="email" autoComplete="username" required/></div>
    </> : <input type="hidden" name="token_hash" value={tokenHash}/>}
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
