import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Button, buttonVariants } from '@/components/ui/button'
import { Brand } from '@/components/brand'
import { Field } from '@/components/fields'
import { Submit } from '@/components/submit'
import { Input } from '@/components/ui/input'
import { authContinuation, authPagePath, inviteCode, invitePath } from '@/lib/invite-continuation'
import { currentPortalSession } from '@/lib/supabase'
import { redeemInvite } from '@/modules/workspace/invitations'
import { staffInvitationAvailability, verifiedInvitation } from '@/modules/workspace/staff-email'
import { invitationNextStep, staffInvitationNotices, staffInvitationPath } from '@/modules/workspace/staff-invitation'
import { switchInviteAccount } from '../auth/actions'

export const metadata: Metadata = { referrer:'strict-origin' }

export default async function JoinWorkspace({searchParams}:{searchParams:Promise<{notice?:string;invite?:string}>}) {
  const [query,session] = await Promise.all([searchParams,currentPortalSession()])
  const invite = inviteCode(query.invite)
  const recipient = session && invite ? await verifiedInvitation(session.db,invite) : null
  const next = invitationNextStep(session?.approval ?? null, { hasCode:!!invite, recipient:recipient?.detail ?? null })
  const continuation = authContinuation(invite,undefined)
  if (next==='password') redirect(authPagePath(staffInvitationPath,continuation))
  const availability = next==='unavailable' && invite && !recipient?.detail && !recipient?.error
    ? await staffInvitationAvailability(invite) : null
  const issue = query.notice==='sign-out-failed' ? 'Your account is still signed in. Try switching accounts again.'
    : next==='unavailable'
    ? recipient?.error || availability==='unavailable' ? staffInvitationNotices.unavailable
      : availability==='cancelled' || availability==='expired' ? staffInvitationNotices[availability]
      : availability==='active' ? 'This link is active. Sign in with the verified email address on the invitation.'
      : 'This account can’t accept the invitation. Check which account you’re signed in with.'
    : query.notice==='invalid' || (query.invite!==undefined && !invite) ? 'Check the invitation code and try again.' : null

  return <main className="entry"><div className="entry-inner"><Brand/><section className="entry-card">
    <h1>Join a workspace</h1>
    {issue && <p className="notice warning" role="alert">{issue}</p>}
    {next==='identify' ? <>
      <p>Use the email address your teammate invited. If you opened a setup email, use its verification link to continue.</p>
      {invite ? <div className="flex flex-wrap gap-2">
        <Link className={buttonVariants({className:'min-h-11'})} href={authPagePath('/register',continuation)}>Create account</Link>
        <Link className={buttonVariants({variant:'outline',className:'min-h-11'})} href={authPagePath('/login',continuation)}>Sign in</Link>
      </div> : <form className="form-grid single" action="/join" method="get">
        <Field label="Invitation code"><Input name="invite" required pattern="[a-f0-9]{64}" maxLength={64} autoComplete="off" spellCheck={false}/></Field>
        <Submit>Continue with code</Submit>
      </form>}
    </> : <>
      <p>Signed in as <bdi className="wrap-anywhere">{session?.email}</bdi>.</p>
      {next==='accept' && recipient?.detail?.workspace && <p>Invitation to <strong><bdi>{recipient.detail.workspace}</bdi></strong></p>}
      {next==='accept' && <form className="form-grid single" action={redeemInvite}>
        {invite ? <input type="hidden" name="code" value={invite}/> :
          <Field label="Invitation code"><Input name="code" required pattern="[a-f0-9]{64}" maxLength={64} autoComplete="off" spellCheck={false}/></Field>}
        <Submit>Join workspace</Submit>
      </form>}
      {next==='unavailable' && (recipient?.error || availability==='unavailable') &&
        <Link href={invitePath('/join',invite)} className={buttonVariants({variant:'outline'})}>Retry invitation</Link>}
      <form className="entry-signup" action={switchInviteAccount}>
        {invite && <input type="hidden" name="invite" value={invite}/>}
        <Button variant="ghost" type="submit">Sign in with a different account</Button>
      </form>
    </>}
  </section></div></main>
}
