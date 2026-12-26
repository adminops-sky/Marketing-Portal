'use client'

import { Submit } from '@/components/submit'
import { useFormAction } from '@/hooks/use-form-action'
import { resendStaffInvitation } from './staff-actions'

export function InvitationResendControl({ workspace, invitation, recipient }: {
  workspace:string
  invitation:string
  recipient:string
}) {
  const [state,action] = useFormAction(resendStaffInvitation.bind(null,workspace,invitation),{})
  return <form action={action}>
    <Submit secondary>Resend setup email<span className="sr-only"> to {recipient}</span></Submit>
    {state.queued && <p role="status">Setup email queued.</p>}
    {state.sent && <p role="status">Email accepted for delivery.</p>}
    {state.error && <p role="alert">{state.error}</p>}
  </form>
}
