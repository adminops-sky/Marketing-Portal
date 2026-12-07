'use client'

import { FormSelect } from '@/components/ui/filter-select'
import { Button } from '@/components/ui/button'
import { useActionState, useRef, useState } from 'react'
import { Field } from './fields'
import { Submit } from './submit'
import { createInvite } from '@/modules/workspace/invitations'
import { AssigneePicker, type AssigneeOption } from '@/modules/workspace/assignee-picker'
import type { BuiltinRoleOption } from '@/modules/workspace/contracts'

export function InviteForm({workspace,roles,managers}:{workspace:string;roles:BuiltinRoleOption[];managers:(AssigneeOption & {role:string})[]}) {
  const [state,action] = useActionState(createInvite.bind(null,workspace),{})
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
    <Field label="Invitee email"><input type="email" name="email" required maxLength={254}/></Field>
    <FormSelect label="Workspace role" name="role" value={role} onValueChange={setRole}
      options={roles.map(({code,name})=>({value:code,label:name}))}/>
    <div className="col-span-full"><AssigneePicker key={role} label="Reports to" name="supervisor"
      options={role==='md'?managers.filter(manager=>['owner','admin'].includes(manager.role)):managers} emptyLabel="No manager"
      placeholder="Search managers" triggerLabel="Show reporting managers"/></div>
    {state.error ? <div className="notice warning form-actions" role="status">{state.error}</div> : null}
    <div className="form-actions"><Submit>Create invitation</Submit></div>
    {state.link && state.code ? <div className="form-actions invite-code">
      <Field label="Invitation link">
        <input ref={linkInput} readOnly value={state.link} onFocus={event=>event.currentTarget.select()}/>
      </Field>
      <div><Button variant="outline" type="button" onClick={() => { if (state.link) void copyLink(state.link) }}>Copy link</Button></div>
      <p role="status">{copyStatus?.link===state.link
        ? copyStatus.copied ? 'Invitation link copied.' : 'Copy the selected invitation link.'
        : 'Invitation ready. Share it privately with the invited teammate within 48 hours.'}</p>
      <details><summary>Use a code instead</summary><Field label="One-time invitation code">
        <input readOnly value={state.code} onFocus={event=>event.currentTarget.select()}/>
      </Field></details>
    </div> : null}
  </form>
}
