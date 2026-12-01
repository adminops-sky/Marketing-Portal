import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Brand } from '@/components/brand'
import { Field } from '@/components/fields'
import { Submit } from '@/components/submit'
import { Input } from '@/components/ui/input'
import { inviteCode, invitePath } from '@/lib/invite-continuation'
import { authenticatedSession } from '@/lib/supabase'
import { staffInvitationAvailability } from '@/modules/workspace/staff-email'
import { staffEmailCredentials, staffInvitationNotice, staffInvitationNoticePath, staffInvitationNotices } from '@/modules/workspace/staff-invitation'
import { setStaffPassword, verifyStaffInvitation } from './actions'
import { StaffInvitationRedirect } from './staff-invitation-redirect'

export const metadata: Metadata = { title:'Accept staff invitation', referrer:'same-origin' }

export default async function StaffInvitation({ searchParams }: { searchParams: Promise<Record<string,string|string[]|undefined>> }) {
  const query = await searchParams
  const invite = inviteCode(query.invite)
  const credentials = staffEmailCredentials(query)
  const settingPassword = !!invite && query.password === '1'
  const notice = staffInvitationNotice(query.notice)
  const availability = invite && !settingPassword && !notice ? await staffInvitationAvailability(invite) : null
  if (settingPassword) {
    const { db } = await authenticatedSession(invite)
    const eligibility = await db.rpc('can_accept_workspace_invite', { invite_code: invite })
    if (eligibility.error) redirect(staffInvitationNoticePath(invite, 'unavailable'))
    if (!eligibility.data) redirect(staffInvitationNoticePath(invite, 'recipient'))
  }

  return <main className="entry">
    <div className="entry-inner"><Brand/>
      <section className="entry-card">
        <h1>{settingPassword ? 'Set your password' : 'Accept your staff invitation'}</h1>
        {settingPassword ? <>
          <p>Choose a password for future sign-ins. New accounts require approval before joining the workspace.</p>
          {query.notice === 'password' && <div className="notice warning" role="alert">Choose another password with at least eight characters.</div>}
          <form className="form-grid single" action={setStaffPassword}>
            <input type="hidden" name="invite" value={invite}/>
            <Field label="New password"><Input name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={128}/></Field>
            <Submit>Set password</Submit>
          </form>
        </> : availability === 'active' && credentials ? <>
          <p>Verify this email link to continue to the workspace.</p>
          <form className="form-grid single" action={verifyStaffInvitation}>
            <input type="hidden" name="invite" value={credentials.invite}/>
            <input type="hidden" name="token_hash" value={credentials.token_hash}/>
            <input type="hidden" name="type" value={credentials.type}/>
            <Submit>Verify invitation</Submit>
          </form>
        </> : invite && availability === 'active' ? <StaffInvitationRedirect invite={invite}/> : <>
          <div className="notice warning" role="alert">{staffInvitationNotices[notice ?? staffInvitationNotice(availability) ?? 'incomplete']}</div>
          <Link className="quiet-link" href={invitePath('/login',invite)}>Continue to sign in</Link>
        </>}
      </section>
    </div>
  </main>
}
