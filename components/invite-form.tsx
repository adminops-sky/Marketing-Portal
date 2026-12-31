'use client'

import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { useState } from 'react'
import { Field } from './fields'
import { InvitationLink } from './invitation-link'
import { Submit } from './submit'
import { useFormAction } from '@/hooks/use-form-action'
import { inviteStaff } from '@/modules/workspace/staff-actions'
import { AssigneePicker, type AssigneeOption } from '@/modules/workspace/assignee-picker'
import { digitalSections, reportingManagers, roleHasNoDepartment, viewerTasks, type BuiltinRoleOption } from '@/modules/workspace/contracts'

export function InviteForm({workspace,roles,managers,departments,owner}:{workspace:string;owner:boolean;departments:{code:string;name:string}[];roles:BuiltinRoleOption[];managers:(AssigneeOption & {role:string;department?:string|null})[]}) {
  const [state,action] = useFormAction(inviteStaff.bind(null,workspace),{})
  const [role,setRole] = useState<string>(roles.find(option=>option.code==='member')?.code ?? roles[0]?.code ?? '')
  const [department,setDepartment] = useState('')

  // React empties a form after its action. A refused one keeps what was typed.
  return <form action={action} className="form-grid" onReset={event=>{ if (state.error && !state.link) event.preventDefault() }}>
    <Field label="Full name"><Input name="name" autoComplete="off" required maxLength={80}/></Field>
    <Field label="Invitee email"><Input type="email" name="email" autoComplete="off" required maxLength={254}/></Field>
    <Field label="Job title"><Input name="title" autoComplete="off" maxLength={100}/></Field>
    <FormSelect label="Workspace role" name="requested_role" value={role} onValueChange={next=>{
      if (roleHasNoDepartment(next)) setDepartment('')
      setRole(next)
    }} options={roles.map(({code,name})=>({value:code,label:name}))}/>
    {!roleHasNoDepartment(role) && <FormSelect label="Department" name="department" required={role==='head'} value={department} onValueChange={setDepartment}
      options={[{value:'',label:'Unassigned',disabled:role==='head'},...departments.map(({code,name})=>({value:code,label:name}))]}/>}
    {role==='viewer' && <small className="col-span-full">{viewerTasks}</small>}
    {digitalSections(role,departments) && <small className="col-span-full">{digitalSections(role,departments)}</small>}
    <div className="col-span-full"><AssigneePicker key={role+department} label="Reports to" name="supervisor"
      options={reportingManagers(managers,role,department,owner)} emptyLabel="No manager"
      placeholder="Search managers" triggerLabel="Show reporting managers"/></div>
    <FormSelect label="Delivery" name="delivery" defaultValue="code" options={[
      {value:'code',label:'Create a private code · 48 hours'},
      {value:'email',label:'Email code and setup link · 1 hour'},
    ]}/>
    {(state.queued || state.sent) && <p className="notice success form-actions" role="status">{state.queued ? 'Invitation saved. Setup email queued.' : 'Email accepted for delivery to '+state.sent+'.'}</p>}
    {state.error ? <div className="notice warning form-actions" role="status">{state.error}</div> : null}
    <div className="form-actions"><Submit>Create invitation</Submit></div>
    {state.link && <InvitationLink link={state.link} code={state.code} hours={state.code ? 48 : 1}/>}
  </form>
}
