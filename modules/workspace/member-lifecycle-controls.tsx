import { UserRoundMinus } from 'lucide-react'
import { FormSelect } from '@/components/ui/filter-select'
import { DetailSheet } from './detail-sheet'
import { RecordEditForm, RecordRemovalDialog } from './record-controls'
import { deleteStaffAccount, moveStaffMember, removeStaffMember } from './staff-actions'

export function MemberLifecycleControls({wid, member, name, email, filters, destinations, owner}:{
  wid:string; member:string; name:string; email:string|null; filters:string; owner?:boolean
  destinations:{id:string;name:string}[]
}) {
  return <>
    {!owner && destinations.length > 0 && <DetailSheet title="Move member" label="Move member" description={name}>
      <RecordEditForm kind="account" submitLabel="Move member" action={moveStaffMember.bind(null,wid,member,filters)}>
        <p>This person will leave this workspace and join the destination as a Member with View access. Their tasks here will become unassigned.</p>
        <FormSelect label="Destination workspace" name="destination" required options={[
          {value:'',label:'Select a workspace'},...destinations.map(item=>({value:item.id,label:item.name})),
        ]}/>
      </RecordEditForm>
    </DetailSheet>}
    <RecordRemovalDialog label="Remove workspace access" accessibleLabel={'Remove workspace access for '+name}
      size="sm" pendingLabel="Removing…" action={removeStaffMember.bind(null,wid,member,filters)}
      triggerVariant="ghost" triggerIcon={<UserRoundMinus aria-hidden="true"/>}
      description={name+' will lose access to this workspace and their tasks here will become unassigned.'}/>
    {!owner && email && <RecordRemovalDialog label="Delete account" accessibleLabel={'Delete account for '+name} confirmationEmail={email}
      size="sm" pendingLabel="Deleting…" action={deleteStaffAccount.bind(null,wid,member,filters)}
      description={<>Permanently delete <strong><bdi>{name}</bdi></strong>’s sign-in, profile, memberships, and personal time entries. Shared work is kept.</>}/>}
  </>
}
