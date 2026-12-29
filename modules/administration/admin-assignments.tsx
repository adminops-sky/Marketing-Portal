'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { useFormAction } from '@/hooks/use-form-action'
import type { AdminAssignment } from '@/lib/portal-admin-types'
import type { PermissionGroup } from '@/lib/access-contracts'
import { DetailSheet } from '@/modules/workspace/detail-sheet'
import { saveAdminDuties } from '@/modules/workspace/permission-group-actions'

type Options = {value:string; label:string; archived?:boolean}[]

export function AdminAssignments({wid,people,roles,groups,user}:{
  wid:string; people:AdminAssignment[]; roles:Options; groups:PermissionGroup[]; user:string
}) {
  if (!people.length) return null
  return <section className="panel" aria-labelledby="admin-assignments">
    <header className="panel-header">
      <div><h2 id="admin-assignments">Administrator assignments</h2>
        <p>Assign a role and permission groups for this workspace. Administrators keep their existing access.</p></div>
    </header>
    <ul className="divide-y border-t border-border">
      {people.map(person=>{
        const role = roles.find(option=>option.value===person.duties.role)
        const active = groups.filter(group=>group.id in person.duties.groups)
        return <li key={person.member_id} id={'admin-'+person.member_id}
          className="flex scroll-mt-24 flex-wrap items-center justify-between gap-3 p-4 text-sm">
          <div className="min-w-0 flex-1 basis-60 wrap-anywhere">
            <strong dir="auto">{person.display_name}</strong>{person.member_id===user && ' (you)'}
            <span className="badge ms-2">{person.platform?'Super Admin':'Admin'}</span>
            <p className="text-muted-foreground">{[role?.label,...active.map(group=>group.name)].filter(Boolean).join(' · ') || 'No additional duties'}</p>
          </div>
          <AssignmentEditor key={JSON.stringify([person.duties,groups.map(g=>[g.id,g.revision])])}
            wid={wid} person={person} roles={roles} groups={groups}/>
        </li>
      })}
    </ul>
  </section>
}

type Assigned={wid:string;person:AdminAssignment;roles:Options;groups:PermissionGroup[]}

function AssignmentEditor(props:Assigned) {
  const {person} = props
  return <DetailSheet title={'Roles and groups for '+person.display_name} triggerSize="sm"
    description="These assignments identify responsibilities in this workspace. They do not change administrator permissions."
    label="Roles and groups" accessibleLabel={'Roles and groups for '+person.display_name}>
    <AssignmentForm {...props}/>
  </DetailSheet>
}

function AssignmentForm({wid,person,roles,groups}:Assigned) {
  const [notice,submit,pending] = useFormAction(saveAdminDuties.bind(null,wid,person.member_id,person.duties),'')
  const [role,setRole] = useState(person.duties.role ?? '')
  const [selected,setSelected] = useState(Object.keys(person.duties.groups))
  const changed = role!==(person.duties.role ?? '') || selected.length!==Object.keys(person.duties.groups).length ||
    selected.some(id=>!(id in person.duties.groups))
  return <form action={submit} aria-busy={pending} onReset={event=>event.preventDefault()} className="grid gap-4">
    <FormSelect label="Operational role" name="role" value={role} onValueChange={setRole}
      options={[{value:'',label:'No additional role'},...roles.filter(option=>!option.archived || option.value===person.duties.role)]}/>
    <fieldset className="grid gap-2 text-sm">
      <legend className="mb-2 font-medium">Permission groups</legend>
      {!groups.length && <p className="text-muted-foreground">Create a group in Workspace roles to assign it here.</p>}
      {groups.map(group=><label key={group.id} className="flex items-center gap-2 wrap-anywhere">
        <input type="checkbox" name="group" value={group.id+'/'+group.revision} checked={selected.includes(group.id)}
          onChange={event=>setSelected(event.target.checked ? [...selected,group.id] : selected.filter(id=>id!==group.id))}/>
        <bdi>{group.name}</bdi>
      </label>)}
    </fieldset>
    {notice && notice!=='saved' && <p role="alert" className="notice warning">{notice}</p>}
    <Button type="submit" disabled={pending || !changed}>{pending?'Saving…':'Save assignments'}</Button>
  </form>
}
