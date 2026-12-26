import type { Metadata } from 'next'
import Link from 'next/link'
import { CircleAlert } from 'lucide-react'
import { AuthForm } from '@/app/login/auth-form'
import { AuthLayout } from '@/app/login/auth-layout'
import { InvitationCodeForm } from '@/app/login/invitation-code-form'
import styles from '@/app/login/login.module.css'
import { Submit } from '@/components/submit'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { authContinuation, invitePath } from '@/lib/invite-continuation'
import { roleLabels, type Role } from '@/modules/workspace/contracts'
import { staffInvitationAvailability } from '@/modules/workspace/staff-email'
import { staffEmailCredentials, staffInvitationNotice, staffInvitationNotices } from '@/modules/workspace/staff-invitation'
import { signOut } from '../actions'
import { setStaffPassword, verifyStaffInvitation } from './actions'
import { staffPasswordSetup } from './setup'
import { StaffInvitationRedirect } from './staff-invitation-redirect'

export const metadata: Metadata = { title: 'Staff invitation', referrer: 'strict-origin' }

export default async function StaffInvitation({ searchParams }: { searchParams: Promise<Record<string,string|string[]|undefined>> }) {
  const query = await searchParams
  const continuation = authContinuation(query.invite, query.authorization_id)
  const { invite, authorizationId } = continuation
  const notice = staffInvitationNotice(query.notice)

  if (query.password === '1') {
    const { email, detail } = await staffPasswordSetup(continuation)
    const role = detail?.role === 'super_admin' ? 'Super Admin' : roleLabels[detail?.role as Role]
    return <AuthLayout title="Create your password" description="You’ll use it with your email the next time you sign in.">
      <p className="wrap-anywhere">Signed in as <bdi>{email}</bdi>{detail?.workspace && <>, joining <bdi>{detail.workspace}</bdi>{role && <> as {role}</>}</>}.</p>
      <AuthForm form="newPassword" action={setStaffPassword} submit="Save password and continue" working="Saving password…"
        fields={[
          { id:'staff-password', name:'password', label:'New password', kind:'new-password', hint:'Use at least 8 characters.' },
          { id:'staff-confirm', name:'confirm_password', label:'Confirm new password', kind:'new-password' },
        ]}>
        {invite && <input type="hidden" name="invite" value={invite}/>}
        {authorizationId && <input type="hidden" name="authorization_id" value={authorizationId}/>}
      </AuthForm>
      <form className={styles.links} action={signOut}><button className="quiet-link w-fit" type="submit">Sign out</button></form>
    </AuthLayout>
  }

  if (query.resend === '1') {
    return <AuthLayout title="Setup link unavailable" description="Ask your administrator to send you a new setup link.">
      <p className={styles.links}><Link className="quiet-link" href="/login">Back to sign in</Link></p>
    </AuthLayout>
  }

  const credentials = staffEmailCredentials(query)
  const availability = invite && !notice ? await staffInvitationAvailability(invite) : null
  const issue = notice ?? staffInvitationNotice(availability)
  return <AuthLayout title="Accept invitation" description={invite
    ? 'Verify your email to continue to the workspace.'
    : 'Open the link in your invitation email or enter the code your teammate shared.'}>
    {issue ? <Alert variant="destructive"><CircleAlert aria-hidden="true"/><AlertDescription>{staffInvitationNotices[issue]}</AlertDescription></Alert> :
      credentials ? <form action={verifyStaffInvitation}>
        <input type="hidden" name="invite" value={credentials.invite}/>
        <input type="hidden" name="token_hash" value={credentials.token_hash}/>
        <input type="hidden" name="type" value={credentials.type}/>
        <Submit>Verify invitation</Submit>
      </form> : invite ? <StaffInvitationRedirect invite={invite}/> : <InvitationCodeForm/>}
    <div className={styles.links}>
      {notice === 'recipient' && <form action={signOut}><button className="quiet-link" type="submit">Sign out and reopen your invitation</button></form>}
      <Link className="quiet-link" href={invitePath('/login',invite)}>Sign in with a password</Link>
    </div>
  </AuthLayout>
}
