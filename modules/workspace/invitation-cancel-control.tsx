import { Archive, Link2Off } from 'lucide-react'
import { InvitationResendControl } from './invitation-resend-control'
import { RecordRemovalDialog } from './record-controls'
import { cancelStaffInvitation, hideStaffInvitation } from './staff-actions'

export function InvitationCancelControl({invite,from}:{
  invite:{workspace_id:string;workspace_name:string;email:string;expires_at:string;can_cancel:boolean;status:string;invitation_id?:string}
  from:'platform'|'team'|'staff'
}) {
  if (invite.invitation_id && ['accepted','expired','cancelled'].includes(invite.status))
    return <RecordRemovalDialog label="Remove from list" accessibleLabel={'Hide invitation for '+invite.email} size="sm"
      triggerVariant="ghost" triggerIcon={<Archive aria-hidden="true"/>} pendingLabel="Hiding…"
      description={<>Hide <bdi>{invite.email}</bdi> from your recent invitations? Other administrators keep their history.</>}
      action={hideStaffInvitation.bind(null,invite.workspace_id,invite.invitation_id,from)}/>
  if (!invite.can_cancel) return null
  return <div className="flex flex-wrap items-start gap-2">
    {invite.invitation_id && <InvitationResendControl workspace={invite.workspace_id} invitation={invite.invitation_id} recipient={invite.email}/>}
    <RecordRemovalDialog label="Revoke link" accessibleLabel={'Revoke link for '+invite.email} size="sm"
    triggerVariant="ghost" triggerIcon={<Link2Off aria-hidden="true"/>} pendingLabel="Revoking…"
    description={<>Revoke the invitation link for <bdi>{invite.email}</bdi> to join <bdi>{invite.workspace_name}</bdi>?</>}
    action={cancelStaffInvitation.bind(null,invite.workspace_id,invite.email,invite.expires_at,from)}/>
  </div>
}
