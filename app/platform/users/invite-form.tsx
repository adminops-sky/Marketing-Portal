'use client'

import { useActionState, useState } from 'react'
import { Field } from '@/components/fields'
import { Input } from '@/components/ui/input'
import { FormSelect } from '@/components/ui/filter-select'
import { Submit } from '@/components/submit'
import { roleLabels } from '@/modules/workspace/contracts'
import { inviteFromPlatform } from '@/modules/workspace/staff-actions'

type Workspace = {id:string;name:string}
export function PlatformInviteForm({workspaces,account}:{
  workspaces:Workspace[];account?:{email:string;name:string;workspace:string|null}
}) {
  const [state,action]=useActionState(inviteFromPlatform.bind(null,account?'recover':'super_admin'),{})
  const [role,setRole]=useState('member')
  if (!workspaces.length) return <p>No workspaces are available for invitations.</p>
  if (state.sent) return <p role="status" className="notice success">Email accepted for delivery to <bdi>{state.sent}</bdi>.</p>
  const defaultWorkspace=account?.workspace && workspaces.some(workspace=>workspace.id===account.workspace)
    ? account.workspace : workspaces.length===1 ? workspaces[0].id : ''
  return <form className="form-grid single" action={action}>
    <FormSelect label="Workspace" name="workspace" required defaultValue={defaultWorkspace}
      options={[{value:'',label:'Choose a workspace'},...workspaces.map(({id,name})=>({value:id,label:name}))]}/>
    <Field label="Full name"><Input name="name" maxLength={80} required defaultValue={account?.name}/></Field>
    <Field label="Sign-in email"><Input name="email" type="email" maxLength={254} required defaultValue={account?.email} readOnly={!!account}/></Field>
    <Field label="Job title"><Input name="title" maxLength={100}/></Field>
    {account ? <FormSelect label="Workspace role" name="requested_role" value={role} onValueChange={setRole}
      options={[{value:'super_admin',label:'Super Admin'},...(['admin','md','manager','lead','member','analyst','viewer'] as const)
        .map(value=>({value,label:roleLabels[value]}))]}/> : <p>This invitation grants platform-wide Super Admin access after acceptance.</p>}
    {account && role==='super_admin' && <p>This role grants platform-wide access after acceptance.</p>}
    <FormSelect label="Delivery" name="delivery" defaultValue="email" options={[
      {value:'email',label:'Send setup email'},
      {value:'code',label:'Copy a private setup link'},
    ]}/>
    {state.error && <p className="notice warning" role="alert">{state.error}</p>}
    {state.link && <Field label="Invitation recovery link"><Input value={state.link} readOnly onFocus={event=>event.currentTarget.select()}/></Field>}
    <div className="form-actions"><Submit>Create invitation</Submit></div>
  </form>
}
