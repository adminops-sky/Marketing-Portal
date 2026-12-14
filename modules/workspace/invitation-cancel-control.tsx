import { Archive, Link2Off } from 'lucide-react'
import { InvitationResendControl } from './invitation-resend-control'
import { RecordRemovalDialog } from './record-controls'
import { cancelStaffInvitation, hideStaffInvitation } from './staff-actions'

const deliveryLabels: Readonly<Record<string,string>> = {
  queued:'Setup email queued.',
  sending:'Sending setup email…',
  accepted:'Setup email accepted for delivery.',
  retrying:'Setup email will retry automatically.',
  rate_limited:'The email service limited sending.',
  failed:'Setup email could not be confirmed.',
  cancelled:'Setup email cancelled.',
}

export function InvitationCancelControl({invite,from}:{
  invite:{workspace_id:string;workspace_name:string;email:string;expires_at:string;can_cancel:boolean;status:string;invitation_id?:string;
    delivery_status?:string|null;can_resend?:boolean}
  from:'platform'|'team'|'staff'
}) {
  const closed = ['accepted','expired','cancelled'].includes(invite.status)
  const delivery = invite.delivery_status ? deliveryLabels[invite.delivery_status] : null
  const resend = (invite.can_resend ?? invite.can_cancel) ? invite.invitation_id : undefined
  return <div className="grid gap-1">
    {delivery && <small>{delivery}</small>}
    <div className="flex flex-wrap items-start gap-2">
      {resend && <InvitationResendControl workspace={invite.workspace_id} invitation={resend} recipient={invite.email}/>}
      {closed && invite.invitation_id && <RecordRemovalDialog label="Remove from list" accessibleLabel={'Hide invitation for '+invite.email} size="sm"
        triggerVariant="ghost" triggerIcon={<Archive aria-hidden="true"/>} pendingLabel="Hiding…"
        description={<>Hide <bdi>{invite.email}</bdi> from your recent invitations? Other administrators keep their history.</>}
        action={hideStaffInvitation.bind(null,invite.workspace_id,invite.invitation_id,from)}/>}
      {!closed && invite.can_cancel && <RecordRemovalDialog label="Revoke link" accessibleLabel={'Revoke link for '+invite.email} size="sm"
        triggerVariant="ghost" triggerIcon={<Link2Off aria-hidden="true"/>} pendingLabel="Revoking…"
        description={<>Revoke the invitation link for <bdi>{invite.email}</bdi> to join <bdi>{invite.workspace_name}</bdi>?</>}
        action={cancelStaffInvitation.bind(null,invite.workspace_id,invite.email,invite.expires_at,from)}/>}
    </div>
  </div>
}
