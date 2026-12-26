'use client'

import Link from 'next/link'
import { CircleCheck } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { AuthForm } from '../../../login/auth-form'
import styles from '../../../login/login.module.css'
import { changePassword } from './actions'

export function ChangePasswordForm({ back }: { back: string }) {
  return <>
    <AuthForm form="changePassword" action={changePassword} submit="Change password" working="Changing password…"
      fields={[
        { id:'current-password', name:'current_password', label:'Current password', kind:'password',
          aside:<Link className="quiet-link" href="/auth/forgot-password">Forgot password?</Link> },
        { id:'new-password', name:'password', label:'New password', kind:'new-password', hint:'Use at least 8 characters.' },
        { id:'confirm-password', name:'confirm_password', label:'Confirm new password', kind:'new-password' },
      ]}
      done={<Alert role="status"><CircleCheck aria-hidden="true"/><AlertDescription>Your password has been changed.</AlertDescription></Alert>}/>
    <p className={styles.links}><Link className="quiet-link" href={back}>Go back</Link></p>
  </>
}
