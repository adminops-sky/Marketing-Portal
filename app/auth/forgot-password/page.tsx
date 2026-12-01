import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Submit } from '@/components/submit'
import { Input } from '@/components/ui/input'
import { supabaseConfig } from '@/lib/config'
import { authContinuation, authPagePath } from '@/lib/invite-continuation'
import { recoveryEmail } from '@/lib/password-recovery'
import { requestPasswordRecovery } from '@/lib/password-recovery-auth'
import { AuthLayout } from '../../login/auth-layout'
import styles from '../../login/login.module.css'

export const metadata = { title: 'Forgot password', referrer: 'same-origin' as const }

const messages = {
  invalid: 'Enter a valid email address.',
  limited: 'Too many reset requests from this network. Wait a few minutes and try again.',
  sent: 'If that email is associated with an account, you’ll receive a password reset link.',
  unavailable: 'Password reset is temporarily unavailable. Try again later.',
}

async function sendRecoveryEmail(form: FormData) {
  'use server'
  const continuation = authContinuation(form.get('invite'), form.get('authorization_id'))
  const input = recoveryEmail.safeParse(form.get('email'))
  if (!input.success) redirect(authPagePath('/auth/forgot-password', continuation, 'invalid'))
  const delivery = await requestPasswordRecovery(input.data)
  const notice = delivery === 'limited' || delivery === 'unavailable' ? delivery : 'sent'
  redirect(authPagePath('/auth/forgot-password', continuation, notice))
}

export default async function ForgotPassword({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!supabaseConfig()) redirect('/?setup=1')
  const query = await searchParams
  const continuation = authContinuation(query.invite, query.authorization_id)
  const { invite, authorizationId } = continuation
  const notice = typeof query.notice === 'string' && Object.hasOwn(messages, query.notice) ? query.notice as keyof typeof messages : null
  const sent = notice === 'sent'

  return <AuthLayout title="Reset your password" description="Enter your work email to receive a password reset link.">
    {notice && <p className={`notice ${sent ? 'success' : 'warning'} ${styles.notice}`} role={sent ? 'status' : 'alert'}>{messages[notice]}</p>}
    {!sent && <form className={styles.form} action={sendRecoveryEmail}>
      {invite && <input type="hidden" name="invite" value={invite}/>}
      {authorizationId && <input type="hidden" name="authorization_id" value={authorizationId}/>}
      <div className={styles.field}>
        <label htmlFor="recovery-email">Email</label>
        <Input id="recovery-email" name="email" type="email" required maxLength={254} autoComplete="email"/>
      </div>
      <div className={styles.submit}><Submit>Send reset link</Submit></div>
    </form>}
    <p className={styles.otherPage}><Link className="quiet-link" href={authPagePath('/login', continuation)}>Back to sign in</Link></p>
  </AuthLayout>
}
