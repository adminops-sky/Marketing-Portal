import { redirect } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { afterAuthPath, authContinuation, authPagePath } from '@/lib/invite-continuation'
import { authenticatedSession } from '@/lib/supabase'
import { RefreshAccess } from '@/modules/workspace/refresh-access'
import { NotificationCenter } from '@/modules/notifications/notification-center'
import { signOut } from '../auth/actions'
import { AuthLayout } from '../login/auth-layout'

export const metadata = { title: 'Account approval', referrer: 'strict-origin' as const }

export default async function PendingApproval({ searchParams }: {
  searchParams: Promise<{ invite?: string; authorization_id?: string }>
}) {
  const query = await searchParams
  const continuation = authContinuation(query.invite, query.authorization_id)
  const { approval: status, email, user } = await authenticatedSession(continuation.invite, continuation.authorizationId)
  if (status === 'approved') redirect(afterAuthPath(continuation))
  if (status === 'missing') redirect(authPagePath('/login',continuation,'session-ended'))

  const unavailable = status === 'unavailable'
  const disabled = status === 'disabled'
  return <AuthLayout title={disabled ? 'Account access suspended' : unavailable ? 'Approval status unavailable' : 'Waiting for approval'}
    description={disabled ? 'Contact your administrator to restore access.' : unavailable
      ? 'We couldn’t check your account status. Try again in a moment.'
      : 'Your account needs approval before you can access Marketing Portal.'}>
    {!disabled && <RefreshAccess waitingForApproval/>}
    <p className="wrap-anywhere"><bdi>{email}</bdi></p>
    <div className="flex flex-wrap gap-2">
      {!disabled && <NotificationCenter key={user} viewerId={user}/>}
      {!disabled && <form action="/pending-approval" method="get">
        {continuation.invite && <input type="hidden" name="invite" value={continuation.invite}/>}
        {continuation.authorizationId && <input type="hidden" name="authorization_id" value={continuation.authorizationId}/>}
        <Button type="submit">Check status</Button>
      </form>}
      <form action={signOut}><Button variant="outline" type="submit">Sign out</Button></form>
    </div>
  </AuthLayout>
}
