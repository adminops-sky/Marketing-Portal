'use client'

import { FormSelect } from '@/components/ui/filter-select'
import { Button } from '@/components/ui/button'
import { useRef, useState } from 'react'
import { Field } from './fields'
import { Submit } from './submit'
import { useFormAction } from '@/hooks/use-form-action'
import { inviteStaff } from '@/modules/workspace/staff-actions'
import { AssigneePicker, type AssigneeOption } from '@/modules/workspace/assignee-picker'
import { roleHasNoDepartment, type BuiltinRoleOption } from '@/modules/workspace/contracts'

export function InviteForm({workspace,roles,managers,departments}:{workspace:string;departments:{code:string;name:string}[];roles:BuiltinRoleOption[];managers:(AssigneeOption & {role:string})[]}) {
  const [state,action] = useFormAction(inviteStaff.bind(null,workspace),{})
  const [role,setRole] = useState<string>(roles.find(option=>option.code==='member')?.code ?? roles[0]?.code ?? '')
  const linkInput = useRef<HTMLInputElement>(null)
  const [copyStatus,setCopyStatus] = useState<{link:string;copied:boolean}>()

  async function copyLink(link: string) {
    try {
      await navigator.clipboard.writeText(new URL(link,window.location.origin).href)
      setCopyStatus({link,copied:true})
    } catch {
      linkInput.current?.focus()
      setCopyStatus({link,copied:false})
    }
  }

  return <form action={action} className="form-grid">
    <FormSelect label="Delivery" name="delivery" defaultValue="code" options={[
      {value:'code',label:'Create a private code · 48 hours'},
      {value:'email',label:'Email code and setup link · 1 hour'},
    ]}/>
    <Field label="Invitee email"><input type="email" name="email" required maxLength={254}/></Field>
    <FormSelect label="Workspace role" name="requested_role" value={role} onValueChange={setRole}
      options={roles.map(({code,name})=>({value:code,label:name}))}/>
    {!roleHasNoDepartment(role) && <FormSelect label="Department" name="department" required={role==='head'}
      options={[{value:'',label:'Unassigned',disabled:role==='head'},...departments.map(({code,name})=>({value:code,label:name}))]}/>}
    <div className="col-span-full"><AssigneePicker key={role} label="Reports to" name="supervisor"
      options={role==='md'?managers.filter(manager=>['owner','admin'].includes(manager.role)):managers} emptyLabel="No manager"
      placeholder="Search managers" triggerLabel="Show reporting managers"/></div>
    {state.sent && <p className="form-actions" role="status">Setup email requested for {state.sent}.</p>}
    {state.error ? <div className="notice warning form-actions" role="status">{state.error}</div> : null}
    <div className="form-actions"><Submit>Create invitation</Submit></div>
    {state.link ? <div className="form-actions invite-code">
      <Field label="Invitation link">
        <input ref={linkInput} readOnly value={state.link} onFocus={event=>event.currentTarget.select()}/>
      </Field>
      <div><Button variant="outline" type="button" onClick={() => { if (state.link) void copyLink(state.link) }}>Copy link</Button></div>
      <p role="status">{copyStatus?.link===state.link
        ? copyStatus.copied ? 'Invitation link copied.' : 'Copy the selected invitation link.'
        : state.code ? 'Invitation ready. Share it privately with the invited teammate within 48 hours.' : 'Share this link privately within one hour.'}</p>
      {state.code && <div><Field label="One-time invitation code">
        <input readOnly value={state.code} onFocus={event=>event.currentTarget.select()}/>
      </Field></div>}
    </div> : null}
  </form>
}
