import type { Metadata } from 'next'
import Link from 'next/link'
import { AuthLayout } from '@/app/login/auth-layout'
import { PasswordInput } from '@/app/login/password-input'
import styles from '@/app/login/login.module.css'
import { Submit } from '@/components/submit'
import { Input } from '@/components/ui/input'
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
    return <AuthLayout title="Create your password" description="Choose a password with 8 to 128 characters to continue.">
      <p className="wrap-anywhere mt-4"><bdi>{email}</bdi>{detail && <> · <bdi>{detail.workspace}</bdi>{role && <> ({role})</>}</>}</p>
      {query.notice === 'password' && <p className="notice warning" role="alert">Use 8 to 128 characters and make sure both passwords match.</p>}
      {query.notice === 'save-failed' && <p className="notice warning" role="alert">We couldn’t save your password. Try a stronger password or reopen your invitation.</p>}
      <form className={styles.form} action={setStaffPassword}>
        {invite && <input type="hidden" name="invite" value={invite}/>}
        {authorizationId && <input type="hidden" name="authorization_id" value={authorizationId}/>}
        <div className={styles.field}><label htmlFor="staff-password">New password</label><PasswordInput id="staff-password" newPassword/></div>
        <div className={styles.field}><label htmlFor="staff-confirm">Confirm new password</label><PasswordInput id="staff-confirm" name="confirm_password" label="password confirmation" newPassword/></div>
        <div className={styles.submit}><Submit>Save password and continue</Submit></div>
      </form>
      <form className={styles.otherPage} action={signOut}><button className="quiet-link" type="submit">Sign out</button></form>
    </AuthLayout>
  }

  if (query.resend === '1') {
    return <AuthLayout title="Setup link unavailable" description="Ask your administrator to send you a new setup link.">
      <p className={styles.otherPage}><Link className="quiet-link" href="/login">Back to sign in</Link></p>
    </AuthLayout>
  }

  const credentials = staffEmailCredentials(query)
  const availability = invite && !notice ? await staffInvitationAvailability(invite) : null
  const issue = notice ?? staffInvitationNotice(availability)
  return <AuthLayout title="Accept invitation" description={invite
    ? 'Verify your email to continue to the workspace.'
    : 'Open the link in your invitation email or enter the code your teammate shared.'}>
    {issue ? <p className="notice warning" role="alert">{staffInvitationNotices[issue]}</p> :
      credentials ? <form className={styles.form} action={verifyStaffInvitation}>
        <input type="hidden" name="invite" value={credentials.invite}/>
        <input type="hidden" name="token_hash" value={credentials.token_hash}/>
        <input type="hidden" name="type" value={credentials.type}/>
        <div className={styles.submit}><Submit>Verify invitation</Submit></div>
      </form> : invite ? <StaffInvitationRedirect invite={invite}/> :
        <form className={styles.form} action="/join" method="get">
          <div className={styles.field}>
            <label htmlFor="invitation-code">Invitation code</label>
            <Input id="invitation-code" name="invite" required pattern="[a-f0-9]{64}" title="Enter the 64-character invitation code" maxLength={64} autoComplete="off" spellCheck={false}/>
          </div>
          <div className={styles.submit}><Submit>Continue with code</Submit></div>
        </form>}
    {notice === 'recipient' && <form className={styles.otherPage} action={signOut}>
      <button className="quiet-link" type="submit">Sign out and reopen your invitation</button>
    </form>}
    <nav className={styles.invitation} aria-label="Invitation options">
      <Link className="quiet-link" href={invitePath('/login',invite)}>Sign in with a password</Link>
    </nav>
  </AuthLayout>
}
