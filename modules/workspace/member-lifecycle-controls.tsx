import { UserRoundMinus } from 'lucide-react'
import { FormSelect } from '@/components/ui/filter-select'
import { DetailSheet } from './detail-sheet'
import { RecordEditForm, RecordRemovalDialog } from './record-controls'
import { deleteStaffAccount, moveStaffMember, removeStaffMember, transferAndRemoveStaff } from './staff-actions'

export function MemberLifecycleControls({wid, member, name, email, filters, destinations=[], owner, successors, platformAdmin=false, workspaceName, roleLabel, keepsPlatformAccess}:{
  wid:string; member:string; name:string; email:string|null; filters:string; owner?:boolean; platformAdmin?:boolean; workspaceName?:string; roleLabel?:string; keepsPlatformAccess?:boolean
  destinations?:{id:string;name:string}[]; successors?:{id:string;name:string}[]
}) {
  return <>
    {!owner && destinations.length > 0 && <DetailSheet title="Move member" label="Move member" description={name}>
      <RecordEditForm kind="account" submitLabel="Move member" action={moveStaffMember.bind(null,wid,member,filters)}>
        <p>This person will leave this workspace and join the destination as a Member with View access. Their tasks here will become unassigned and their open leads will wait for a new owner.</p>
        <FormSelect label="Destination workspace" name="destination" required options={[
          {value:'',label:'Select a workspace'},...destinations.map(item=>({value:item.id,label:item.name})),
        ]}/>
      </RecordEditForm>
    </DetailSheet>}
    <WorkspaceRemovalControl name={name} workspace={workspaceName} role={roleLabel} owner={owner} keepsPlatformAccess={keepsPlatformAccess}
      successors={successors} action={owner && successors ? transferAndRemoveStaff.bind(null,wid,member,filters)
        : removeStaffMember.bind(null,wid,member,filters)}/>
    {(!owner || platformAdmin) && email && <RecordRemovalDialog label="Delete account" accessibleLabel={'Delete account for '+name} confirmationEmail={email}
      size="sm" pendingLabel="Deleting…" action={deleteStaffAccount.bind(null,wid,member,filters)}
      description={<>Permanently delete <strong><bdi>{name}</bdi></strong>’s sign-in, profile, memberships, and personal time entries. Shared work is kept. Sole ownership must be transferred before deletion.</>}/>}
  </>
}


export function WorkspaceRemovalControl({name,workspace,role,owner,successors,action,keepsPlatformAccess}: {
  name:string;workspace?:string;role?:string;owner?:boolean;keepsPlatformAccess?:boolean;successors?:{id:string;name:string}[]
  action:(state:string,form:FormData)=>Promise<string>
}) {
  const description=<><bdi>{name}</bdi>{role && <> ({role})</>} will lose their membership in {workspace ? <bdi>{workspace}</bdi> : 'this workspace'}.
    {keepsPlatformAccess && ' Their platform-wide Super Admin access stays active.'} Their account and work history stay intact. Their tasks here will become unassigned and their open leads will wait for a new owner.</>
  return owner && successors ? <DetailSheet title="Remove workspace owner" label="Remove from workspace"
    accessibleLabel={'Remove workspace access for '+name} description="Choose how to keep this workspace owned." triggerSize="sm">
    <RecordEditForm kind="account" submitLabel="Remove workspace access" removalWarning={description} action={action}>
      <FormSelect label="New owner" name="successor" defaultValue="" options={[
        {value:'',label:'Keep another active owner'},...successors.map(person=>({value:person.id,label:person.name})),
      ]}/>
      <p>{description}</p>
      <p>If this is the last active owner, select a successor before removing access.</p>
    </RecordEditForm>
  </DetailSheet> : <RecordRemovalDialog label="Remove from workspace" accessibleLabel={'Remove workspace access for '+name}
    size="sm" pendingLabel="Removing…" action={action} triggerVariant="ghost" triggerIcon={<UserRoundMinus aria-hidden="true"/>}
    description={description}/>
}
