import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Button, buttonVariants } from '@/components/ui/button'
import { Brand } from '@/components/brand'
import { Field } from '@/components/fields'
import { Submit } from '@/components/submit'
import { authContinuation, authPagePath, inviteCode } from '@/lib/invite-continuation'
import { currentPortalSession } from '@/lib/supabase'
import { redeemInvite } from '@/modules/workspace/invitations'
import { verifiedInvitation } from '@/modules/workspace/staff-email'
import { invitationNextStep, staffInvitationPath } from '@/modules/workspace/staff-invitation'
import { switchInviteAccount } from '../auth/actions'

export const metadata: Metadata = { referrer:'strict-origin' }

export default async function JoinWorkspace({searchParams}:{searchParams:Promise<{notice?:string;invite?:string}>}) {
  const [query,session] = await Promise.all([searchParams,currentPortalSession()])
  const invite = inviteCode(query.invite)
  const recipient = session && invite ? await verifiedInvitation(session.db,invite) : null
  const next = invitationNextStep(session?.approval ?? null, { hasCode:!!invite, recipient:recipient?.detail ?? null })
  const continuation = authContinuation(invite,undefined)
  if (next==='password') redirect(authPagePath(staffInvitationPath,continuation))

  return <main className="entry"><div className="entry-inner"><Brand/><section className="entry-card">
    <h1>Join a workspace</h1>
    {next==='identify' ? <>
      <p>Use the email address your teammate invited. If you opened a setup email, use its verification link to continue.</p>
      {invite ? <div className="flex flex-wrap gap-2">
        <Link className={buttonVariants({className:'min-h-11'})} href={authPagePath('/register',continuation)}>Create account</Link>
        <Link className={buttonVariants({variant:'outline',className:'min-h-11'})} href={authPagePath('/login',continuation)}>Sign in</Link>
      </div> : <form className="form-grid single" action="/join" method="get">
        <Field label="Invitation code"><input name="invite" required pattern="[a-f0-9]{64}" maxLength={64} autoComplete="off" spellCheck={false}/></Field>
        <Submit>Continue with code</Submit>
      </form>}
    </> : <>
      <p>You are signed in as <bdi>{session?.email}</bdi>. Use the account that matches the invitation.</p>
      {(next==='unavailable' || query.notice==='invalid') && <p className="notice warning" role="alert">
        This invitation is unavailable. Check the invited email or ask your administrator for a new link.
      </p>}
      {next==='accept' && <form className="form-grid single" action={redeemInvite}>
        <Field label="Invitation code"><input name="code" defaultValue={invite} required maxLength={64} autoComplete="off" spellCheck={false}/></Field>
        <Submit>Join workspace</Submit>
      </form>}
      <form className="entry-signup" action={switchInviteAccount}>
        {invite && <input type="hidden" name="invite" value={invite}/>}
        <Button variant="ghost" type="submit">Sign in with a different account</Button>
      </form>
    </>}
  </section></div></main>
}
