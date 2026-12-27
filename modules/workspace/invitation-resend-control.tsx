'use client'

import { InvitationLink } from '@/components/invitation-link'
import { Submit } from '@/components/submit'
import { useFormAction } from '@/hooks/use-form-action'
import { newInvitationLink, resendStaffInvitation, type StaffInvitationState } from './staff-actions'

export function InvitationResendControl({ workspace, invitation, recipient }: {
  workspace:string
  invitation:string
  recipient:string
}) {
  const [state,action] = useFormAction(resendStaffInvitation.bind(null,workspace,invitation),{})
  // Pressed again too soon, the server refuses and the link on screen still works, so it stays.
  const [renewed,renew] = useFormAction<StaffInvitationState>(async shown=>{
    const next = await newInvitationLink(workspace,invitation)
    return {...next,link:next.link ?? shown.link}
  },{})
  const error = state.error || renewed.error
  return <div className="grid gap-2">
    <div className="flex flex-wrap gap-2">
      <form action={action}><Submit secondary>Resend setup email<span className="sr-only"> to {recipient}</span></Submit></form>
      <form action={renew}><Submit secondary>New link<span className="sr-only"> for {recipient}</span></Submit></form>
    </div>
    {state.queued && <p role="status">Setup email queued.</p>}
    {state.sent && <p role="status">Email accepted for delivery.</p>}
    {renewed.link && <InvitationLink link={renewed.link} hours={1}/>}
    {error && <p role="alert" className="action-error">{error}</p>}
  </div>
}
