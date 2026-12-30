'use client'

import { useActionState } from 'react'
import { InvitationLink } from '@/components/invitation-link'
import { Submit } from '@/components/submit'
import { connectionLost } from '@/lib/connection-lost'
import { newInvitationLink, resendStaffInvitation, type StaffInvitationState } from './staff-actions'

export function InvitationResendControl({ workspace, invitation, recipient }: {
  workspace:string
  invitation:string
  recipient:string
}) {
  const [state,action] = useActionState<StaffInvitationState,FormData>(async (shown,form)=>{
    const next: StaffInvitationState = await (form.has('link') ? newInvitationLink : resendStaffInvitation)(workspace,invitation)
      .catch(error=>({error:connectionLost(error)}))
    // Without a word about the link, such as "too soon" or a lost connection, the one on screen still works.
    return {...next,link:next.link ?? shown.link}
  },{})
  return <div className="grid gap-2">
    <div className="flex flex-wrap gap-2">
      <form action={action}><Submit secondary>Resend setup email<span className="sr-only"> to {recipient}</span></Submit></form>
      <form action={action}><input type="hidden" name="link" value="1"/><Submit secondary>New link<span className="sr-only"> for {recipient}</span></Submit></form>
    </div>
    {state.queued && <p role="status">Setup email queued.</p>}
    {state.sent && <p role="status">Email accepted for delivery.</p>}
    {state.link && <InvitationLink link={state.link} hours={48}/>}
    {state.error && <p role="alert" className="action-error">{state.error}</p>}
  </div>
}
