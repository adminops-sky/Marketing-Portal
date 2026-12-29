import Link from 'next/link'
import { CircleAlert, MailCheck } from 'lucide-react'
import { redirect } from 'next/navigation'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { supabaseConfig } from '@/lib/config'
import { afterAuthPath, authContinuation, authPagePath } from '@/lib/invite-continuation'
import { accountApproval, database } from '@/lib/supabase'
import { signIn, signUp } from '../auth/actions'
import { AuthForm } from './auth-form'
import { AuthLayout } from './auth-layout'
import { NoticeToast } from './notice-toast'
import styles from './login.module.css'

const problems: Record<string, string> = {
  confirmation: 'This confirmation link is invalid or has expired. Ask your administrator for help confirming the account.',
  'session-ended': 'Your session has ended. Sign in to continue.',
}
const results: Record<string, string> = {
  'signed-out': 'You’re signed out.',
  'account-deleted': 'Your account has been deleted.',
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

  const notice = query.notice ?? ''
  const problem = Object.hasOwn(problems, notice) ? problems[notice] : null
  const result = Object.hasOwn(results, notice) ? results[notice] : null

  return <AuthLayout title={register ? 'Create your account' : 'Sign in to your workspace'}
    description={invite ? 'Use the email address your teammate invited.'+(register ? ' You’ll create a password after you confirm it.' : '')
      : register ? 'Use your work email. You’ll create a password after you confirm it, and an administrator approves each new account.' : 'Use your work email and password.'}>
    {result && <NoticeToast message={result} success/>}
    {problem && <Alert variant="destructive"><CircleAlert aria-hidden="true"/><AlertDescription>{problem}</AlertDescription></Alert>}
    {notice === 'check-email' && <Alert role="status"><MailCheck aria-hidden="true"/>
      <AlertTitle>Check your email</AlertTitle>
      <AlertDescription>Open the link we sent to confirm your email and create your password. If you already have an account, the link signs you in.
        {invite && ' If you open it on another device, open your invitation again afterwards.'}</AlertDescription></Alert>}
    <AuthForm key={register ? 'register' : 'login'} form={register ? 'signUp' : 'signIn'} action={register ? signUp : signIn}
      submit={register ? 'Create account' : 'Sign in'} working={register ? 'Creating account…' : 'Signing in…'}
      fields={[
        { id:'login-email', name:'email', label:'Email', kind:'email' },
        ...(register ? [] : [{ id:'login-password', name:'password', label:'Password', kind:'password' as const,
          aside:<Link className="quiet-link" href={authPagePath('/auth/forgot-password', continuation)}>Forgot password?</Link> }]),
      ]}>
      {authorizationId && <input type="hidden" name="authorization_id" value={authorizationId}/>}
      {invite && <input type="hidden" name="invite" value={invite}/>}
    </AuthForm>
    <div className={styles.links}>
      <p>{register ? 'Already registered?' : 'New to Marketing Portal?'}
        <Link className="quiet-link" href={authPagePath(register ? '/login' : '/register', continuation)}>
          {register ? 'Sign in' : 'Create an account'}
        </Link></p>
      {!register && <p>Invited by a teammate?
        <Link className="quiet-link" href={'/auth/staff-invitation'+(invite?'?invite='+invite:'')}>Accept invitation</Link></p>}
    </div>
  </AuthLayout>
}
