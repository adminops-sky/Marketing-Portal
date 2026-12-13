'use client'

import { useSyncExternalStore } from 'react'
import { Submit } from '@/components/submit'
import styles from '@/app/login/login.module.css'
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
    <form className={styles.form} action={verifyStaffInvitation} onSubmit={() => {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
    }}>
      <input type="hidden" name="invite" value={result.session.invite}/>
      <input type="hidden" name="refresh_token" value={result.session.refresh_token}/>
      <input type="hidden" name="type" value={result.session.type}/>
      <div className={styles.submit}><Submit>Verify invitation</Submit></div>
    </form>
  </>

  if (!fragment) return <p className="mt-4">Sign in with the invited email address, or request a setup link to create a password.</p>
  return <div className="notice warning" role="alert">{staffInvitationNotices[result.notice]}</div>
}
