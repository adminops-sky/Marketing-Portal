import { RecordRemovalDialog } from './record-controls'
import { cancelStaffInvitation } from './staff-actions'

export function InvitationCancelControl({invite,from}:{
  invite:{workspace_id:string;workspace_name:string;email:string;expires_at:string;can_cancel:boolean}
  from:'platform'|'team'|'staff'
}) {
  if (!invite.can_cancel) return null
  return <RecordRemovalDialog label="Cancel invitation" accessibleLabel={'Cancel invitation for '+invite.email} size="sm"
    triggerVariant="ghost" pendingLabel="Cancelling…"
    description={<>Cancel the invitation for <bdi>{invite.email}</bdi> to join <bdi>{invite.workspace_name}</bdi>?</>}
    action={cancelStaffInvitation.bind(null,invite.workspace_id,invite.email,invite.expires_at,from)}/>
}
