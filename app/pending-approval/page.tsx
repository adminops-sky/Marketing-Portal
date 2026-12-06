import { redirect } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { afterAuthPath, authContinuation, authPagePath } from '@/lib/invite-continuation'
import { accountApproval, authenticatedSession } from '@/lib/supabase'
import { NotificationCenter } from '@/modules/notifications/notification-center'
import { signOut } from '../auth/actions'
import { AuthLayout } from '../login/auth-layout'

export const metadata = { title: 'Account approval', referrer: 'no-referrer' as const }

export default async function PendingApproval({ searchParams }: {
  searchParams: Promise<{ invite?: string; authorization_id?: string }>
}) {
  const query = await searchParams
  const continuation = authContinuation(query.invite, query.authorization_id)
  const { db, email } = await authenticatedSession(continuation.invite, continuation.authorizationId)
  const status = await accountApproval(db)
  if (status === 'approved') redirect(afterAuthPath(continuation))
  if (status === 'missing') redirect(authPagePath('/login',continuation,'session-ended'))

  const unavailable = status === 'unavailable'
  return <AuthLayout title={unavailable ? 'Approval status unavailable' : 'Waiting for approval'}
    description={unavailable
      ? 'We couldn’t check your account status. Try again in a moment.'
      : 'Your account needs approval before you can access Marketing Portal.'}>
    <p className="wrap-anywhere"><bdi>{email}</bdi></p>
    <div className="flex flex-wrap gap-2">
      <NotificationCenter/>
      <form action="/pending-approval" method="get">
        {continuation.invite && <input type="hidden" name="invite" value={continuation.invite}/>}
        {continuation.authorizationId && <input type="hidden" name="authorization_id" value={continuation.authorizationId}/>}
        <Button type="submit">Check status</Button>
      </form>
      <form action={signOut}><Button variant="outline" type="submit">Sign out</Button></form>
    </div>
  </AuthLayout>
}
