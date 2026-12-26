'use client'

import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { AuthForm } from '../../login/auth-form'
import { AuthLayout } from '../../login/auth-layout'
import { resetPassword } from './actions'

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
  return <AuthForm form={refresh ? 'reset' : 'newPassword'} action={resetPassword} submit="Set new password" working="Saving password…"
    fields={[
      ...(refresh ? [{ id:'reset-email', name:'email', label:'Account email', kind:'email' as const }] : []),
      { id:'new-password', name:'password', label:'New password', kind:'new-password', hint:'Use at least 8 characters.' },
      { id:'confirm-password', name:'confirm_password', label:'Confirm new password', kind:'new-password' },
    ]}>
    {refresh ? <input type="hidden" name="refresh_token" value={refresh}/> : <input type="hidden" name="token_hash" value={tokenHash}/>}
    <input type="hidden" name="type" value="recovery"/>
  </AuthForm>
}
