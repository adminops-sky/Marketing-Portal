'use client'

import { InvitationLink } from '@/components/invitation-link'
import { useFormAction } from '@/hooks/use-form-action'
import type { PermissionGroup } from '@/lib/access-contracts'
import { GroupChoices } from './permission-group-controls'
import { FormSelect } from '@/components/ui/filter-select'
import { Dialog } from '@base-ui/react/dialog'
import { KeyRound, UserPlus, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Field } from '@/components/fields'
import { Submit } from '@/components/submit'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { customRoleKinds, type CustomRole } from '@/modules/administration/custom-role-permissions'
import { digitalSections, exceptionsStay, reportingChange, reportingManagers, roleChangeWarning, roleHasNoDepartment, viewerTasks, type BuiltinRoleOption } from './contracts'
import { AssigneePicker, type AssigneeOption } from './assignee-picker'
import { DetailSheet } from './detail-sheet'
import { inviteStaff, sendStaffPasswordReset, updateMemberRole } from './staff-actions'

type Department = { code: string; name: string }
type StaffRoleOption = Omit<BuiltinRoleOption,'code'> & {code:string}
type RoleOption = Pick<CustomRole,'role_id' | 'name' | 'access_level'>

function StaffDialog({ title, description, label, accessibleLabel, children }: {
  title: string; description: string; label: ReactNode; accessibleLabel: string; children: ReactNode
}) {
  return <Dialog.Root>
    <Dialog.Trigger render={<Button type="button" aria-label={accessibleLabel} variant="ghost" size="sm"/>}>{label}</Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Backdrop className="overlay-backdrop fixed inset-0 z-50"/>
      <Dialog.Popup className="panel overlay-surface fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto">
        <div className="panel-header">
          <div><Dialog.Title>{title}</Dialog.Title><Dialog.Description>{description}</Dialog.Description></div>
          <Dialog.Close render={<Button type="button" aria-label="Close dialog" variant="ghost" size="icon-sm"/>}><X aria-hidden="true"/></Dialog.Close>
        </div>
        {children}
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>
}

function StaffAccessFields({ role, roles, customRoles = [], departments, department, changeRole, changeDepartment }: {
  role: string; roles: StaffRoleOption[]; customRoles?: RoleOption[]; department: string; departments: Department[];
  changeRole: (role: string) => void; changeDepartment: (department: string) => void;
}) {
  const withoutDepartment = roleHasNoDepartment(role)
  const customRole = customRoles.find(option=>option.role_id===role)
  return <>
    <FormSelect label="Workspace role" name="requested_role" value={role} onValueChange={nextRole => {
      if (roleHasNoDepartment(nextRole)) changeDepartment('')
      changeRole(nextRole)
    }}
      options={[
        ...roles.map(({ code, name, archived })=>({value:code,label:name,detail:archived ? 'Archived' : undefined})),
        ...customRoles.map(option=>({value:option.role_id,label:option.name,detail:'Works like: '+customRoleKinds[option.access_level].label})),
      ]}/>
    {!withoutDepartment && <FormSelect label="Department" name="department" value={department} required={role==='head'}
      onValueChange={changeDepartment}
      options={[{value:'',label:'Unassigned',disabled:role==='head'}, ...departments.map(option=>({value:option.code,label:option.name,detail:option.code}))]}/>}
    {role==='viewer' && <small className="col-span-full">{viewerTasks}</small>}
    {digitalSections(role,departments) && <small className="col-span-full">{digitalSections(role,departments)}</small>}
    {customRole && <small className="col-span-full">
      Assigning {customRole.name} replaces this member’s section permissions, individual exceptions and access level.
      {' Works like: '+customRoleKinds[customRole.access_level].label+'. '+customRoleKinds[customRole.access_level].help}
    </small>}
  </>
}

export function StaffInviteDialog({ workspace, roles, departments, managers, allowSuperAdmin, groups=[], groupNotice, owner=false }: {
  groups?:PermissionGroup[]; groupNotice?:ReactNode; owner?:boolean
  workspace: string; roles: BuiltinRoleOption[]; departments: Department[]; managers:(AssigneeOption & {role:string;department?:string|null})[]; allowSuperAdmin:boolean
}) {
  const [state, action] = useFormAction(inviteStaff.bind(null,workspace),{})
  // The answer about an earlier person says nothing about the next one.
  const [seen, setSeen] = useState<typeof state>()
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [title, setTitle] = useState('')
  const defaultRole = roles.find(option=>option.code==='member')?.code ?? roles[0]?.code ?? ''
  const [role, setRole] = useState<string>(defaultRole)
  const [department, setDepartment] = useState('')
  const choices = allowSuperAdmin ? [{code:'super_admin',name:'Super Admin',archived:false},...roles] : roles
  const eligibleManagers = reportingManagers(managers,role,department,owner)

  function startAnotherInvite() {
    setSeen(state)
    setEmail('')
    setName('')
    setTitle('')
    setRole(defaultRole)
    setDepartment('')
  }

  // The other answers live in the drawer and go with it, so a form that was left starts empty.
  return <DetailSheet primary title="Invite team member" description="Send a setup email or share a private invitation code."
    label={<><UserPlus aria-hidden="true"/>Invite team member</>} onOpenChange={open=>{ if (!open) startAnotherInvite() }} away={startAnotherInvite}>
    {state!==seen && email && (state.queued === email.trim().toLowerCase() || state.sent === email.trim().toLowerCase()) ?
      <div className="form-grid single">
        <p className="notice success" role="status">{state.queued ? 'Invitation saved. Setup email queued.' : 'Email accepted for delivery to '+state.sent+'.'}</p>
        <Button type="button" variant="outline" className="justify-self-start" onClick={startAnotherInvite}>Invite another person</Button>
      </div> :
      <form action={action} className="form-grid" onReset={event=>{ if (state.error && !state.link) event.preventDefault() }}>
        <Field label="Full name"><Input name="name" value={name} onChange={event=>setName(event.target.value)} required maxLength={80} autoComplete="name"/></Field>
        <Field label="Email"><Input name="email" type="email" value={email} onChange={event=>setEmail(event.target.value)} required maxLength={254} autoComplete="email"/></Field>
        <Field label="Job title"><Input name="title" value={title} onChange={event=>setTitle(event.target.value)} maxLength={100} autoComplete="organization-title"/></Field>
        <StaffAccessFields role={role} roles={choices} department={department} departments={departments}
          changeRole={setRole} changeDepartment={setDepartment}/>
        <div className="col-span-full"><AssigneePicker key={role+department} label="Reports to" name="supervisor" options={eligibleManagers}
          emptyLabel="No manager" placeholder="Search managers" triggerLabel="Show reporting managers"/></div>
        {role!=='super_admin' && (groupNotice ? <div className="col-span-full">{groupNotice}</div>
          : <GroupChoices groups={groups.filter(group=>!group.archived)}/>)}
        <div className="col-span-full"><FormSelect name="delivery" label="Delivery" defaultValue="email" options={[
            {value:'email',label:'Email code and setup link · 1 hour'},
            {value:'code',label:'Copy a private setup link'},
          ]}/></div>
        {state.error && state!==seen && <p role="alert" className="notice warning col-span-full">{state.error}</p>}
        {state.link && <InvitationLink link={state.link} code={state.code} hours={state.code ? 48 : 1} to={state.to}/>}
        <div className="form-actions"><Submit>Create invitation</Submit></div>
      </form>}
  </DetailSheet>
}

export function StaffRoleForm({ workspace, member, memberRole, customRole, customRoles, memberDepartment, roles, departments, allowSuperAdmin }: {
  workspace: string; member: string; memberRole: string; memberDepartment: string;
  customRole?: RoleOption; customRoles?: RoleOption[]; roles: BuiltinRoleOption[]; departments: Department[]; allowSuperAdmin:boolean
}) {
  const [state, action] = useFormAction(async (previous,form) => {
    const result = await updateMemberRole(workspace,previous,form)
    // The page reloads this form with the saved role, so a message inside it would disappear.
    if (result.saved) toast.success('Role saved.')
    return result
  },{} as Awaited<ReturnType<typeof updateMemberRole>>)
  const current = customRole?.role_id ?? memberRole
  const [role, setRole] = useState(current)
  const [department, setDepartment] = useState(memberDepartment)
  const changed = role!==current || department!==memberDepartment

  return <form className="panel" action={action} aria-labelledby="member-role-heading" onReset={event=>{ if (state.error) event.preventDefault() }}>
    <header className="panel-header"><div><h2 id="member-role-heading">Role and department</h2>
      <p>The role and department decide which sections this person opens, who they can give tasks to and who they manage.</p></div></header>
    <input type="hidden" name="member" value={member}/>
    <div className="form-grid">
      <StaffAccessFields role={role} roles={allowSuperAdmin ? [{code:'super_admin',name:'Super Admin',archived:false},...roles] : roles} customRoles={customRoles} department={department} departments={departments}
        changeRole={setRole} changeDepartment={setDepartment}/>
      {role==='super_admin' && <p className="notice warning col-span-full">Super Admin grants full access to every workspace and platform settings.</p>}
      {roleChangeWarning(role,current) && <p className="notice warning col-span-full">{roleChangeWarning(role,current)}</p>}
      {changed && <small className="col-span-full">{reportingChange}</small>}
      {exceptionsStay(role,current) && <small className="col-span-full">{exceptionsStay(role,current)}</small>}
      {state.error && <p role="alert" className="notice warning col-span-full">{state.error}</p>}
      <div className="form-actions">
        <Submit disabled={!changed}>Save role</Submit>
      </div>
    </div>
  </form>
}

export function StaffPasswordResetDialog({ workspace, member, email }: { workspace: string; member: string; email: string }) {
  const [state, action] = useFormAction(sendStaffPasswordReset.bind(null, workspace, member, email), {})

  return <StaffDialog title="Send password reset link" description={'Send a link to '+email+' so they can choose a new password.'}
    label={<><KeyRound aria-hidden="true"/>Send reset link</>} accessibleLabel={'Send password reset link to '+email}>
    {state.sent ? <div className="form-grid single">
      <p className="notice success" role="status">Password reset link sent to {state.sent}.</p>
    </div> : <form action={action} className="form-grid single">
      {state.error && <p className="notice warning" role="alert">{state.error}</p>}
      <div className="form-actions"><Submit>Send reset link</Submit></div>
    </form>}
  </StaffDialog>
}
