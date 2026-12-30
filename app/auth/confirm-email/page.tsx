import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { Submit } from '@/components/submit'
import { emailLinkCredentials } from '@/lib/email-link'
import { authContinuation, authPagePath, authorizationCallbackCookie, inviteCallbackCookie } from '@/lib/invite-continuation'
import { AuthLayout } from '../../login/auth-layout'
import styles from '../../login/login.module.css'
import { confirmEmail } from '../actions'

export const metadata: Metadata = { title:'Verify email', referrer:'strict-origin' }

export default async function ConfirmEmail({searchParams}:{
  searchParams:Promise<Record<string,string|string[]|undefined>>
}) {
  const query = await searchParams
  if (typeof query.code==='string' && /^[A-Za-z0-9_-]{1,2048}$/.test(query.code)) {
    redirect('/auth/callback?code='+query.code)
  }
  const credentials = emailLinkCredentials(query)
  const jar = await cookies()
  const continuation = authContinuation(jar.get(inviteCallbackCookie)?.value, jar.get(authorizationCallbackCookie)?.value)
  return credentials
    ? <AuthLayout title="Verify your email" description="Confirm this link to finish setting up your account and sign in.">
      <form action={confirmEmail}>
        <input name="token_hash" type="hidden" value={credentials.token_hash}/>
        <input name="type" type="hidden" value={credentials.type}/>
        <Submit>Verify and sign in</Submit>
      </form>
    </AuthLayout>
    : <AuthLayout title="Verify your email" description="This link is incomplete, expired or already used. Enter your email again to get a new one.">
      <div className={styles.links}>
        <Link className="quiet-link" href={authPagePath('/register', continuation)}>Send a new link</Link>
        <Link className="quiet-link" href={authPagePath('/login', continuation)}>Go to sign in</Link>
      </div>
    </AuthLayout>
}
