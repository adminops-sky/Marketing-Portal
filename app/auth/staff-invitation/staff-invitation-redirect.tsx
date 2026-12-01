'use client'

import Link from 'next/link'
import { useSyncExternalStore } from 'react'
import { Submit } from '@/components/submit'
import { invitePath } from '@/lib/invite-continuation'
import { staffEmailRedirectFragment, staffInvitationNotices } from '@/modules/workspace/staff-invitation'
import { verifyStaffInvitation } from './actions'

function subscribe(listener: () => void) {
  window.addEventListener('hashchange', listener)
  return () => window.removeEventListener('hashchange', listener)
}

export function StaffInvitationRedirect({ invite }: { invite: string }) {
  // Supabase's default emails return the verified session in a browser-only fragment.
  const fragment = useSyncExternalStore(subscribe, () => window.location.hash, () => null)
  if (fragment === null) return <>
    <p aria-live="polite">Checking your invitation…</p>
    <noscript><Link className="quiet-link" href={invitePath('/login', invite)}>Continue to sign in</Link></noscript>
  </>
  const result = staffEmailRedirectFragment(invite, fragment)

  if (result.session) return <>
    <p>Verify this email link to continue to the workspace.</p>
    <form className="form-grid single" action={verifyStaffInvitation} onSubmit={() => {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
    }}>
      <input type="hidden" name="invite" value={result.session.invite}/>
      <input type="hidden" name="refresh_token" value={result.session.refresh_token}/>
      <input type="hidden" name="type" value={result.session.type}/>
      <Submit>Verify invitation</Submit>
    </form>
  </>

  return <>
    <div className="notice warning" role="alert">{staffInvitationNotices[result.notice]}</div>
    <Link className="quiet-link" href={invitePath('/login', invite)}>Continue to sign in</Link>
  </>
}
