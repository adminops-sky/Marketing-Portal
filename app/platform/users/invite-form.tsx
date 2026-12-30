'use client'

import { useState } from 'react'
import { Field } from '@/components/fields'
import { InvitationLink } from '@/components/invitation-link'
import { Input } from '@/components/ui/input'
import { FormSelect } from '@/components/ui/filter-select'
import { Submit } from '@/components/submit'
import { useFormAction } from '@/hooks/use-form-action'
import { roleLabels, viewerTasks } from '@/modules/workspace/contracts'
import { inviteFromPlatform } from '@/modules/workspace/staff-actions'

type Workspace = {id:string;name:string}
export function PlatformInviteForm({workspaces,account}:{
  workspaces:Workspace[];account?:{email:string;name:string;workspace:string|null}
}) {
  const [state,action]=useFormAction(inviteFromPlatform.bind(null,account?'recover':'super_admin'),{})
  const [role,setRole]=useState('member')
  const [name,setName]=useState(account?.name ?? '')
  const [email,setEmail]=useState(account?.email ?? '')
  const [title,setTitle]=useState('')
  const [delivery,setDelivery]=useState('email')
  const [workspace,setWorkspace]=useState(()=>account?.workspace && workspaces.some(item=>item.id===account.workspace)
    ? account.workspace : workspaces.length===1 ? workspaces[0].id : '')
  if (!workspaces.length) return <p>No workspaces are available for invitations.</p>
  if (state.queued) return <p role="status" className="notice success">Invitation saved. Setup email queued.</p>
  if (state.sent) return <p role="status" className="notice success">Email accepted for delivery to <bdi>{state.sent}</bdi>.</p>
  return <form className="form-grid single" action={action} onReset={event=>{ if (state.error && !state.link) event.preventDefault() }}>
    <FormSelect label="Workspace" name="workspace" required value={workspace} onValueChange={setWorkspace}
      options={[{value:'',label:'Choose a workspace'},...workspaces.map(({id,name})=>({value:id,label:name}))]}/>
    <Field label="Full name"><Input name="name" maxLength={80} required value={name} onChange={event=>setName(event.target.value)}/></Field>
    <Field label="Sign-in email"><Input name="email" type="email" maxLength={254} required value={email} onChange={event=>setEmail(event.target.value)} readOnly={!!account}/></Field>
    <Field label="Job title"><Input name="title" maxLength={100} value={title} onChange={event=>setTitle(event.target.value)}/></Field>
    {account ? <FormSelect label="Workspace role" name="requested_role" value={role} onValueChange={setRole}
      options={[{value:'super_admin',label:'Super Admin'},...(['admin','md','manager','lead','member','analyst','viewer'] as const)
        .map(value=>({value,label:roleLabels[value]}))]}/> : <p>This invitation grants platform-wide Super Admin access after acceptance.</p>}
    {account && role==='super_admin' && <p>This role grants platform-wide access after acceptance.</p>}
    {account && role==='viewer' && <small>{viewerTasks}</small>}
    <FormSelect label="Delivery" name="delivery" value={delivery} onValueChange={setDelivery} options={[
      {value:'email',label:'Send setup email'},
      {value:'code',label:'Copy a private setup link'},
    ]}/>
    {state.error && <p className="notice warning" role="alert">{state.error}</p>}
    {state.link && <InvitationLink link={state.link} code={state.code} hours={state.code ? 48 : 1}/>}
    <div className="form-actions"><Submit>Create invitation</Submit></div>
  </form>
}
