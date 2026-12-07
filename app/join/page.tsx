import { Button } from '@/components/ui/button'
import type { Metadata } from 'next'
import { Brand } from '@/components/brand'
import { Field } from '@/components/fields'
import { Submit } from '@/components/submit'
import { inviteCode } from '@/lib/invite-continuation'
import { authenticatedSession } from '@/lib/supabase'
import { redeemInvite } from '@/modules/workspace/invitations'
import { switchInviteAccount } from '../auth/actions'

export const metadata: Metadata = { referrer:'no-referrer' }

export default async function JoinWorkspace({searchParams}:{searchParams:Promise<{notice?:string;invite?:string}>}) {
  const query = await searchParams
  const invite = inviteCode(query.invite)
  const {email} = await authenticatedSession(invite)
  return <main className="entry"><div className="entry-inner"><Brand/><section className="entry-card">
    <h1>Join a workspace</h1><p>You are signed in as {email}. Use the account that matches the invitation.</p>
    {query.notice==='invalid' ? <div className="notice warning" role="status">This invitation is unavailable. Check the email address, expiration and code.</div> : null}
    <form className="form-grid single" action={redeemInvite}>
      <Field label="Invitation code"><input name="code" defaultValue={invite} required maxLength={64} autoComplete="off" spellCheck={false}/></Field>
      <Submit>Join workspace</Submit>
    </form>
    <form className="entry-signup" action={switchInviteAccount}>
      {invite ? <input type="hidden" name="invite" value={invite}/> : null}
      <Button variant="ghost" type="submit">Sign in with a different account</Button>
    </form>
  </section></div></main>
}
