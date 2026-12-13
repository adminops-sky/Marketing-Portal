import Link from 'next/link'
import { Check } from 'lucide-react'
import { redirect } from 'next/navigation'
import { Submit } from '@/components/submit'
import { Input } from '@/components/ui/input'
import { supabaseConfig } from '@/lib/config'
import { afterAuthPath, authContinuation, authPagePath } from '@/lib/invite-continuation'
import { accountApproval, database } from '@/lib/supabase'
import { signIn, signUp } from '../auth/actions'
import { AuthLayout } from './auth-layout'
import { PasswordInput } from './password-input'
import styles from './login.module.css'

const messages: Record<string, string> = {
  invalid: 'Enter a valid email address and a password with 8 to 128 characters.',
  credentials: 'We couldn’t sign you in with those details. Check your email and password, or use Forgot password.',
  signup: 'We couldn’t create your account. Try again or contact your administrator.',
  'auth-unavailable': 'The sign-in service is temporarily unavailable. Try again in a moment.',
  'weak-password': 'Choose a stronger password. Use a longer passphrase or a password manager.',
  'signup-closed': 'Account registration is closed. Ask your administrator for access.',
  'signup-email-rate': 'We’ve reached the limit for sending confirmation emails. Wait before trying again, or contact your administrator.',
  'signup-email-invalid': 'Enter a valid work email address.',
  'signup-email-unavailable': 'We couldn’t send a confirmation email to this address. Contact your administrator.',
  rate: 'Too many authentication attempts. Try again in a few minutes.',
  'check-email': 'Check your email to confirm your account.',
  confirmation: 'This confirmation link is invalid or has expired. Ask your administrator for help confirming the account.',
  'signed-out': 'You’re signed out.',
  'account-deleted': 'Your account has been deleted.',
  'session-ended': 'Your session has ended. Sign in to continue.',
}

export type AuthPageProps = { searchParams: Promise<{ notice?: string; authorization_id?: string; invite?: string }> }

export async function AuthScreen({ searchParams, register = false }: AuthPageProps & { register?: boolean }) {
  if (!supabaseConfig()) redirect('/?setup=1')
  const db = await database()
  const [{ data }, query] = await Promise.all([db.auth.getClaims(), searchParams])
  const continuation = authContinuation(query.invite, query.authorization_id)
  const { invite, authorizationId } = continuation
  if (data?.claims.sub) {
    if (invite) redirect(afterAuthPath(continuation))
    const approval = await accountApproval(db)
    if (approval === 'password-required') redirect(authPagePath('/auth/staff-invitation',continuation))
    if (approval === 'approved') redirect(afterAuthPath(continuation))
    if (approval !== 'missing') redirect(authPagePath('/pending-approval', continuation))
  }

  const message = query.notice === 'check-email' && invite
    ? 'Confirm your email, then reopen your invitation if you use another device. Your account may need approval before you can join.'
    : query.notice && Object.hasOwn(messages, query.notice) ? messages[query.notice] : null
  const signedOut = query.notice === 'signed-out'
  const informational = signedOut || query.notice === 'check-email' || query.notice === 'account-deleted'

  return <AuthLayout title={register ? 'Create your account' : 'Sign in to your workspace'}
    description={invite ? 'Use the email address your teammate invited.' : 'Use your work email to access Marketing Portal.'}>
    {message && <p className={`notice ${informational ? 'success' : 'warning'} ${styles.notice}`} role={informational ? 'status' : 'alert'}>
      {signedOut && <Check size={16} aria-hidden="true"/>}{message}
    </p>}
    <form action={register ? signUp : signIn} className={styles.form}>
      {authorizationId && <input type="hidden" name="authorization_id" value={authorizationId}/>}
      {invite && <input type="hidden" name="invite" value={invite}/>}
      <div className={styles.field}>
        <label htmlFor="login-email">Email</label>
        <Input id="login-email" name="email" type="email" required maxLength={254} autoComplete="email"/>
      </div>
      <div className={styles.field}>
        <div className={styles.fieldHeading}>
          <label htmlFor="login-password">Password</label>
          {!register && <Link className="quiet-link" href={authPagePath('/auth/forgot-password', continuation)}>Forgot password?</Link>}
        </div>
        <PasswordInput id="login-password" newPassword={register}/>
        {register && <small>Use at least eight characters. New accounts require approval.</small>}
      </div>
      <div className={styles.submit}><Submit>{register ? 'Create account' : 'Sign in'}</Submit></div>
    </form>
    {!register && <nav className={styles.invitation} aria-label="Staff invitation">
      <Link className="quiet-link" href={'/auth/staff-invitation'+(invite?'?invite='+invite:'')}>Accept invitation</Link>
      <Link className="quiet-link" href="/auth/staff-invitation?resend=1">Resend setup link</Link>
    </nav>}
    <p className={styles.otherPage}>{register ? 'Already registered? ' : 'New to Marketing Portal? '}
      <Link className="quiet-link" href={authPagePath(register ? '/login' : '/register', continuation)}>
        {register ? 'Sign in' : 'Create an account'}
      </Link>
    </p>
  </AuthLayout>
}
