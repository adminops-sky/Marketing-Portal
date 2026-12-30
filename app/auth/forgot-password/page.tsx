import Link from 'next/link'
import { MailCheck } from 'lucide-react'
import { redirect } from 'next/navigation'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { checkAuthForm, type AuthState } from '@/lib/auth-forms'
import { supabaseConfig } from '@/lib/config'
import { authContinuation, authPagePath } from '@/lib/invite-continuation'
import { requestPasswordRecovery } from '@/lib/password-recovery-auth'
import { authLimited } from '@/lib/signup'
import { AuthForm } from '../../login/auth-form'
import { AuthLayout } from '../../login/auth-layout'
import styles from '../../login/login.module.css'

export const metadata = { title: 'Forgot password', referrer: 'same-origin' as const }

async function sendRecoveryEmail(_state: AuthState, form: FormData): Promise<AuthState> {
  'use server'
  const { data, state } = checkAuthForm('recovery', form)
  if (state) return state
  const delivery = await requestPasswordRecovery(data.email)
  if (delivery === 'limited') return { ...authLimited, email: data.email }
  if (delivery === 'unavailable') return { toast: 'Password reset is temporarily unavailable. Try again later.', email: data.email }
  // Every other result looks the same, because it can depend on whether the address has an account.
  return { done: true }
}

export default async function ForgotPassword({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!supabaseConfig()) redirect('/?setup=1')
  const query = await searchParams

  return <AuthLayout title="Reset your password" description="Enter your work email and we’ll send you a link to choose a new password.">
    <AuthForm form="recovery" action={sendRecoveryEmail} submit="Send reset link" working="Sending link…"
      fields={[{ id:'recovery-email', name:'email', label:'Email', kind:'email' }]}
      done={<Alert role="status"><MailCheck aria-hidden="true"/>
        <AlertTitle>Check your email</AlertTitle>
        <AlertDescription>If that address has an account, a reset link is on its way. It can take a few minutes, so check your spam folder too. Wait a minute before you ask for another one.</AlertDescription>
      </Alert>}/>
    <p className={styles.links}><Link className="quiet-link" href={authPagePath('/login', authContinuation(query.invite, query.authorization_id))}>Back to sign in</Link></p>
  </AuthLayout>
}
