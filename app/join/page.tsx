import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { CircleAlert } from 'lucide-react'
import { Submit } from '@/components/submit'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { buttonVariants } from '@/components/ui/button'
import { authContinuation, authPagePath, inviteCode, invitePath } from '@/lib/invite-continuation'
import { currentPortalSession } from '@/lib/supabase'
import { redeemInvite } from '@/modules/workspace/invitations'
import { staffInvitationAvailability, verifiedInvitation } from '@/modules/workspace/staff-email'
import { invitationNextStep, staffInvitationNotices, staffInvitationPath } from '@/modules/workspace/staff-invitation'
import { switchInviteAccount } from '../auth/actions'
import { AuthLayout } from '../login/auth-layout'
import { InvitationCodeForm } from '../login/invitation-code-form'
import styles from '../login/login.module.css'

export const metadata: Metadata = { referrer:'strict-origin' }

export default async function JoinWorkspace({searchParams}:{searchParams:Promise<{notice?:string;invite?:string}>}) {
  const [query,session] = await Promise.all([searchParams,currentPortalSession()])
  const invite = inviteCode(query.invite)
  const recipient = session && invite ? await verifiedInvitation(session.db,invite) : null
  const next = invitationNextStep(session?.approval ?? null, { hasCode:!!invite, recipient:recipient?.detail ?? null })
  const continuation = authContinuation(invite,undefined)
  // A code that is not for this account must not stop the person from choosing a password.
  if (next==='password') redirect(authPagePath(staffInvitationPath,recipient?.detail || recipient?.error ? continuation : authContinuation(undefined,undefined)))
  const availability = next==='unavailable' && invite && !recipient?.detail && !recipient?.error
    ? await staffInvitationAvailability(invite) : null
  const issue = query.notice==='sign-out-failed' ? 'Your account is still signed in. Try switching accounts again.'
    : next==='unavailable'
    ? recipient?.error || availability==='unavailable' ? staffInvitationNotices.unavailable
      : availability==='cancelled' || availability==='expired' ? staffInvitationNotices[availability]
      : availability==='active' ? 'This link is active. Sign in with the verified email address on the invitation.'
      : 'This account can’t accept the invitation. Check which account you’re signed in with.'
    : query.notice==='invalid' || (query.invite!==undefined && !invite) ? 'Check the invitation code and try again.' : null

  return <AuthLayout title="Join a workspace" description={next==='identify'
    ? 'Use the email address your teammate invited. If you received a setup email, open the link in it instead.'
    : <>Signed in as <bdi>{session?.email}</bdi>.</>}>
    {issue && <Alert variant="destructive"><CircleAlert aria-hidden="true"/><AlertDescription>{issue}</AlertDescription></Alert>}
    {next==='accept' && recipient?.detail?.workspace && <p>You’re invited to <strong><bdi>{recipient.detail.workspace}</bdi></strong>.</p>}
    {next==='identify' && invite ? <div className="grid gap-3">
      <Link className={buttonVariants({className:'h-11 text-sm'})} href={authPagePath('/register',continuation)}>Create account</Link>
      <Link className={buttonVariants({variant:'outline',className:'h-11 text-sm'})} href={authPagePath('/login',continuation)}>Sign in</Link>
    </div> : next!=='unavailable' && !invite ? <InvitationCodeForm/> : null}
    {next==='accept' && invite && <form action={redeemInvite}>
      <input type="hidden" name="code" value={invite}/>
      <Submit>Join workspace</Submit>
    </form>}
    {next==='unavailable' && (recipient?.error || availability==='unavailable') &&
      <Link href={invitePath('/join',invite)} className={buttonVariants({variant:'outline',size:'lg',className:'w-fit'})}>Retry invitation</Link>}
    {next!=='identify' && <form className={styles.links} action={switchInviteAccount}>
      {invite && <input type="hidden" name="invite" value={invite}/>}
      <button className="quiet-link w-fit" type="submit">Sign in with a different account</button>
    </form>}
  </AuthLayout>
}
