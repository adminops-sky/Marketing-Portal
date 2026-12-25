import Link from 'next/link'
import { passwordRecoveryCredentials } from '@/lib/password-recovery'
import { AuthLayout } from '../../login/auth-layout'
import styles from '../../login/login.module.css'
import { PasswordForm, RecoveryRedirect } from './password-form'

export const metadata = { title: 'Set a new password', referrer: 'strict-origin' as const }

export default async function ResetPassword({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams
  const credentials = passwordRecoveryCredentials(query)
  if (credentials) return <AuthLayout title="Set a new password" description="Choose a new password for your Marketing Portal account.">
    <PasswordForm tokenHash={credentials.token_hash}/>
    <p className={styles.otherPage}><Link className="quiet-link" href="/login">Back to sign in</Link></p>
  </AuthLayout>

  if (query.notice === 'updated') return <AuthLayout title="Password updated" description="You can now sign in with your new password.">
    <p className={styles.otherPage}><Link className="quiet-link" href="/login">Continue to sign in</Link></p>
  </AuthLayout>

  const message = query.notice === 'rate' ? 'Too many attempts. Wait a few minutes and reopen the link from your email.'
    : query.notice === 'password' ? 'Choose a different password that meets your account’s password requirements.'
      : query.notice === 'failed' ? 'The password could not be updated. Request a new link and try again.'
        : 'This password reset link is incomplete, expired, or already used.'
  return <RecoveryRedirect><AuthLayout title="Reset your password" description={message}>
    <p className={styles.otherPage}><Link className="quiet-link" href="/auth/forgot-password">Request a new reset link</Link></p>
  </AuthLayout></RecoveryRedirect>
}
