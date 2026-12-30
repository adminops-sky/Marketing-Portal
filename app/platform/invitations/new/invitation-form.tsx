'use client'

import { useActionState, useEffect, useOptimistic, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Field } from '@/components/fields'
import { InvitationLink } from '@/components/invitation-link'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { connectionLost } from '@/lib/connection-lost'
import type { PermissionGroup } from '@/lib/access-contracts'
import { AssigneePicker, type AssigneeOption } from '@/modules/workspace/assignee-picker'
import { canSupervise, digitalSections, roleHasNoDepartment, viewerTasks } from '@/modules/workspace/contracts'
import { GroupChoices } from '@/modules/workspace/permission-group-controls'
import { inviteFromPlatform } from '@/modules/workspace/staff-actions'
import { FormSection } from '../../form-section'
import styles from '../../platform.module.css'

export type WorkspaceInvitationChoices = {
  roles: {value:string;label:string}[]
  departments: {code:string;name:string}[]
  managers: (AssigneeOption & {role:string;department?:string|null})[]
  groups: PermissionGroup[]
  hasOwnerAuthority: boolean
}

function AssignmentFields({choices}:{choices:WorkspaceInvitationChoices}) {
  const [role,setRole] = useState(choices.roles.find(option=>option.value==='member')?.value ?? choices.roles[0].value)
  const [department,setDepartment] = useState('')
  const eligible = choices.managers.filter(manager=>canSupervise(manager.role,role) && (['owner','admin','md','super_admin'].includes(manager.role) ||
    (choices.hasOwnerAuthority && manager.role==='head') || (manager.department ?? '')===department))
  return <>
    <FormSelect label="Workspace role" name="requested_role" required value={role} options={choices.roles} onValueChange={next=>{
      setRole(next)
      setDepartment('')
    }}/>
    {!roleHasNoDepartment(role) && <FormSelect label="Department" name="department" required={role==='head'} value={department}
      onValueChange={setDepartment} options={[
        {value:'',label:'Unassigned',disabled:role==='head'},
        ...choices.departments.map(item=>({value:item.code,label:item.name})),
      ]}/>}
    {role==='viewer' && <small>{viewerTasks}</small>}
    {digitalSections(role,choices.departments) && <small>{digitalSections(role,choices.departments)}</small>}
    <AssigneePicker key={role+':'+department} label="Reports to" name="supervisor" options={eligible}
      emptyLabel="No manager" placeholder="Search reporting managers" triggerLabel="Show reporting managers"/>
    <GroupChoices groups={choices.groups}/>
  </>
}

type WorkspaceOption={id:string;name:string}

function WorkspacePicker({workspaces,selected,hasMore,initialQuery,disabled,choose}:{
  workspaces:WorkspaceOption[];selected:WorkspaceOption|null;hasMore:boolean;initialQuery:string;disabled:boolean
  choose:(item:WorkspaceOption)=>void
}) {
  const [query,setQuery]=useState(initialQuery)
  const [cursors,setCursors]=useState<string[]>([])
  const [retry,setRetry]=useState(0)
  const [response,setResponse]=useState<{key:string;rows:WorkspaceOption[];failed?:boolean}>()
  const term=query.trim()
  const after=cursors.at(-1)
  const key=JSON.stringify([term,after,retry])
  const remote=hasMore && (!!term || !!after)
  const page=remote && response?.key===key ? response : null
  const loading=remote && !page
  const rows=remote ? page?.rows.slice(0,30)??[] :
    workspaces.filter(row=>row.name.toLowerCase().includes(term.toLowerCase()))
  const next=remote ? (page?.rows.length??0)>30 : hasMore
  const visible=selected && !rows.some(row=>row.id===selected.id) ? [selected,...rows] : rows

  // Filter a complete first page locally. A partial list needs a fresh scoped lookup.
  useEffect(()=>{
    if (!remote) return
    const controller=new AbortController()
    const timer=window.setTimeout(async()=>{
      const params=new URLSearchParams({q:term})
      if (after) params.set('after',after)
      try {
        const result=await fetch('/api/platform/invitation-workspaces?'+params,{signal:controller.signal,cache:'no-store'})
        if (!result.ok) throw new Error('Workspace search failed')
        const rows:WorkspaceOption[]=await result.json()
        if (!controller.signal.aborted) setResponse({key,rows})
      } catch {
        if (!controller.signal.aborted) setResponse({key,rows:[],failed:true})
      }
    },after ? 0 : 250)
    return ()=>{
      window.clearTimeout(timer)
      controller.abort()
    }
  },[after,key,remote,term])

  return <>
      {(hasMore || workspaces.length>8 || !!query) && <Field label="Find a workspace"><Input type="search" value={query} maxLength={100} disabled={disabled}
        onChange={event=>{setQuery(event.target.value);setCursors([])}}/></Field>}
      <FormSelect label="Workspace" required value={selected?.id??''} disabled={disabled||loading||!rows.length}
        options={[{value:'',label:'Choose a workspace',disabled:true},...visible.map(row=>({value:row.id,label:row.name}))]}
        onValueChange={value=>{
          const match=rows.find(row=>row.id===value)
          if (!match) return
          setQuery('')
          setCursors([])
          choose(match)
        }}/>
    {loading ? <p className={styles.wide} role="status">Searching workspaces…</p> : page?.failed ?
      <div className={styles.wide} role="alert">Workspace search failed. <Button type="button" variant="outline" onClick={()=>setRetry(retry+1)}>Retry</Button></div> :
      !rows.length && <p className={styles.wide} role="status">No matching workspaces</p>}
    {(after || next) && <nav className={styles.wide+' flex flex-wrap gap-2'} aria-label="Invitation workspace pages">
      {after && <Button type="button" variant="outline" disabled={disabled||loading} onClick={()=>setCursors(cursors.slice(0,-1))}>Previous workspaces</Button>}
      {next && <Button type="button" variant="outline" disabled={disabled||loading} onClick={()=>setCursors([...cursors,rows[rows.length-1].id])}>Next workspaces</Button>}
    </nav>}
  </>
}

export function WorkspaceInvitationForm({workspaces,selected,query,hasMore,choices,choicesError}:{
  workspaces:WorkspaceOption[]
  selected:WorkspaceOption|null
  query:string
  hasMore:boolean
  choices:WorkspaceInvitationChoices|null
  choicesError?:string
}) {
  const workspace=selected?.id??''
  const [active,select]=useOptimistic(selected)
  const router=useRouter()
  const [navigating,startNavigation]=useTransition()
  const [name,setName]=useState('')
  const [email,setEmail]=useState('')
  const [title,setTitle]=useState('')
  const [delivery,setDelivery]=useState('email')
  const [result,submit,saving]=useActionState(async (_previous:Awaited<ReturnType<typeof submitInvitation>>|null,form:FormData)=>{
    return submitInvitation(form)
  },null)
  const currentResult=!navigating && result?.workspace===workspace && result.email===email ? result.state : null

  return <>
    <FormSection title="Workspace" about="Where this person will work.">
      <WorkspacePicker workspaces={workspaces} selected={active} hasMore={hasMore} initialQuery={query} disabled={saving||navigating}
        choose={item=>startNavigation(()=>{
          select(item)
          router.replace('/platform/invitations/new?'+new URLSearchParams({workspace:item.id}),{scroll:false})
        })}/>
      {!navigating && choicesError && <p role="alert" className={styles.wide+' notice warning'}>{choicesError}</p>}
    </FormSection>
    <form action={submit}>
      <fieldset className="min-w-0" disabled={saving}>
        <input type="hidden" name="workspace" value={workspace}/>
        <FormSection title="Person" about="The full name becomes their display name.">
        <Field label="Full name"><Input name="name" autoComplete="name" required maxLength={80}
          value={name} onChange={event=>setName(event.target.value)}/></Field>
        <Field label="Sign-in email"><Input name="email" autoComplete="email" type="email" required maxLength={254}
          value={email} onChange={event=>setEmail(event.target.value)}/></Field>
        <Field label="Job title"><Input name="title" autoComplete="organization-title" maxLength={100}
          value={title} onChange={event=>setTitle(event.target.value)}/></Field>
        </FormSection>
        {(navigating || choices) && <FormSection title="Access" about="What they may open, and who they report to.">
        {navigating ? <p className="text-sm text-muted-foreground" role="status">Loading roles and reporting options…</p> :
          choices && <AssignmentFields key={workspace} choices={choices}/>}
        </FormSection>}
        <FormSection title="Invitation" about="How they get their setup link.">
        <FormSelect label="Delivery" name="delivery" value={delivery} onValueChange={setDelivery} options={[
          {value:'email',label:'Send setup email'},
          {value:'code',label:'Copy a private setup link'},
        ]}/>
        {currentResult?.error && <p className={styles.wide+' notice warning'} role="alert">{currentResult.error}</p>}
        {currentResult?.queued && <p className={styles.wide+' notice success'} role="status">Invitation saved. Setup email queued.</p>}
        {currentResult?.sent && <p className={styles.wide+' notice success'} role="status">Email accepted for delivery to <bdi>{currentResult.sent}</bdi>.</p>}
        {currentResult?.link && <InvitationLink link={currentResult.link} code={currentResult.code} hours={currentResult.code ? 48 : 1}/>}
        </FormSection>
        <div className={styles.formFooter}><Button size="lg" type="submit" disabled={navigating||!choices||saving}>{saving?'Creating invitation…':'Create invitation'}</Button></div>
      </fieldset>
    </form>
  </>
}

async function submitInvitation(form:FormData) {
  return {workspace:form.get('workspace'),email:form.get('email'),
    state:await inviteFromPlatform('staff',{},form).catch((error):Awaited<ReturnType<typeof inviteFromPlatform>>=>({error:connectionLost(error)}))}
}
