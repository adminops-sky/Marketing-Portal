import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Brand } from '@/components/brand'
import { Field } from '@/components/fields'
import { Submit } from '@/components/submit'
import { Input } from '@/components/ui/input'
import { inviteCode, invitePath } from '@/lib/invite-continuation'
import { authenticatedSession } from '@/lib/supabase'
import { staffInvitationAvailability, verifiedInvitation } from '@/modules/workspace/staff-email'
import { staffEmailCredentials, staffInvitationNotice, staffInvitationNoticePath, staffInvitationNotices } from '@/modules/workspace/staff-invitation'
import { resendStaffSetup, setStaffPassword, verifyStaffInvitation } from './actions'
import { StaffInvitationRedirect } from './staff-invitation-redirect'
import { PasswordInput } from '@/app/login/password-input'
import { roleLabels, type Role } from '@/modules/workspace/contracts'

export const metadata: Metadata = { title:'Accept staff invitation', referrer:'same-origin' }

export default async function StaffInvitation({ searchParams }: { searchParams: Promise<Record<string,string|string[]|undefined>> }) {
  const query = await searchParams
  const invite = inviteCode(query.invite)
  const credentials = staffEmailCredentials(query)
  const settingPassword = !!invite && query.password === '1'
  const notice = staffInvitationNotice(query.notice)
  const availability = invite && !settingPassword && !notice ? await staffInvitationAvailability(invite) : null
  let workspace:string|undefined
  let role:string|undefined
  if (settingPassword) {
    const { db } = await authenticatedSession(invite)
    const eligibility=await verifiedInvitation(db,invite)
    if (eligibility.error) redirect(staffInvitationNoticePath(invite,'unavailable'))
    if (!eligibility.detail) redirect(staffInvitationNoticePath(invite,'recipient'))
    if (eligibility.detail.needsPassword===false) redirect(invitePath('/join',invite))
    workspace=eligibility.detail.workspace
    role=eligibility.detail.role==='super_admin'?'Super Admin':roleLabels[eligibility.detail.role as Role]
  }

  return <main className="entry">
    <div className="entry-inner"><Brand/>
      <section className="entry-card">
        <h1>{settingPassword ? 'Set your password' : 'Accept your staff invitation'}</h1>
        {settingPassword ? <>
          <p>{workspace ? <>You’ve been invited to <strong><bdi>{workspace}</bdi></strong>{role && <> as {role}</>}. </> : null}
            Choose a password with at least eight characters to continue.</p>
          {query.notice === 'password' && <div className="notice warning" role="alert">Use at least eight characters and make sure both passwords match.</div>}
          <form className="form-grid single" action={setStaffPassword}>
            <input type="hidden" name="invite" value={invite}/>
            <div className="field"><label htmlFor="staff-password">New password</label><PasswordInput id="staff-password" newPassword/></div>
            <Field label="Confirm new password"><Input name="confirm_password" type="password" autoComplete="new-password" required minLength={8} maxLength={128}/></Field>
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
        </> : <>
          {invite && availability==='active' ? <StaffInvitationRedirect invite={invite}/> :
            notice || availability ? <div className={notice==='recovery-sent'?'notice success':'notice warning'} role="status">
              {staffInvitationNotices[notice ?? staffInvitationNotice(availability) ?? 'incomplete']}
            </div> : <p>Enter the email your inviter used. We’ll send a new setup link if your invitation is still active.</p>}
          {notice!=='recovery-sent' && <form className="form-grid single" action={resendStaffSetup}>
            <Field label="Invited email"><Input name="email" type="email" autoComplete="email" required maxLength={254}/></Field>
            <Submit>Send setup link</Submit>
          </form>}
          <Link className="quiet-link" href={invitePath('/login',invite)}>Sign in with an existing password</Link>
        </>}
      </section>
    </div>
  </main>
}
