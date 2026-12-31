'use client'

import Link from 'next/link'
import { useSyncExternalStore } from 'react'
import { Submit } from '@/components/submit'
import { Alert, AlertDescription } from '@/components/ui/alert'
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
    <noscript>Enable JavaScript to verify this link or sign in with your password.</noscript>
  </>
  const result = staffEmailRedirectFragment(invite, fragment)

  if (result.session) return <>
    <form action={verifyStaffInvitation} onSubmit={() => {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
    }}>
      <input type="hidden" name="invite" value={result.session.invite}/>
      <input type="hidden" name="refresh_token" value={result.session.refresh_token}/>
      <input type="hidden" name="type" value={result.session.type}/>
      <Submit>Verify invitation</Submit>
    </form>
  </>

  if (!fragment) return <p>Sign in with the invited email address, or <Link className="quiet-link" href={'/register?invite='+invite}>create an account</Link> with it.</p>
  return <Alert variant="destructive"><AlertDescription>{staffInvitationNotices[result.notice]}</AlertDescription></Alert>
}
