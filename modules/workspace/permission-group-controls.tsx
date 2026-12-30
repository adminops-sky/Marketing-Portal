'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Field } from '@/components/fields'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { useFormAction } from '@/hooks/use-form-action'
import type { PermissionGroup } from '@/lib/access-contracts'
import { workspaceFeatures, workspaceFeatureKeys, isWorkspaceFeature } from './features'
import { DetailSheet } from './detail-sheet'
import { RecordRemovalDialog } from './record-controls'
import { saveGroup, changeGroups } from './permission-group-actions'

const options = [
  {value:'',label:'Inherit'}, {value:'deny',label:'Block'}, {value:'view',label:'View'},
  {value:'editor',label:'Editor'}, {value:'full',label:'Full access'},
]

export function RetryPermissionGroups() {
  const router = useRouter()
  const [pending, start] = useTransition()
  return <Button type="button" variant="outline" size="sm" disabled={pending}
    onClick={() => start(() => router.refresh())}>{pending ? 'Loading groups…' : 'Retry loading groups'}</Button>
}

export function GroupEditor({wid,group}:{wid:string;group?:PermissionGroup}) {
  const target = group ? {id:group.id,revision:group.revision} : null
  return <div className="flex flex-wrap items-center gap-2">
    <DetailSheet title={group?'Edit permission group':'Create permission group'}
      description="The level you choose replaces the one from the role, so it can also take access away. With several groups the highest level counts, and a block always wins. A level set for one person wins over the group, and no group goes beyond the limits of the role."
      label={group?'Edit':'Create group'} accessibleLabel={group?'Edit '+group.name:undefined} triggerSize={group?'sm':'lg'}>
      <GroupForm {...{wid,group,target}}/>
    </DetailSheet>
    {group && (!group.member_count ? <RecordRemovalDialog size="sm" label="Archive" pendingLabel="Archiving…"
      accessibleLabel={'Archive '+group.name} action={saveGroup.bind(null,wid,target,true)}
      description={<>Archive <bdi>{group.name}</bdi>? It will be unavailable for new assignments. Whoever has an open invitation with this group can still join, but without the group.</>}/>
      : <small className="text-muted-foreground">Unassign members to archive</small>)}
  </div>
}

function GroupForm({wid,group,target}:{wid:string;group?:PermissionGroup;target:Parameters<typeof saveGroup>[1]}) {
  const [notice,submit,pending] = useFormAction(saveGroup.bind(null,wid,target,false),'')
  const [name,setName] = useState(group?.name ?? '')
  const [purpose,setPurpose] = useState(group?.purpose ?? '')
  const [levels,setLevels] = useState<Record<string,string>>(
    ()=>Object.fromEntries(Object.entries(group?.entries ?? {}).map(([k,v])=>[k,v.level])))
  const changed = workspaceFeatureKeys.filter(key=>levels[key])
  return <form action={submit} className="form-grid single" aria-busy={pending} onReset={event=>event.preventDefault()}>
    <Field label="Group name"><Input name="name" value={name} onChange={e=>setName(e.target.value)} required maxLength={80}/></Field>
    <Field label="Purpose"><Input name="purpose" value={purpose} onChange={e=>setPurpose(e.target.value)} maxLength={300}/></Field>
    <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2">
      <legend className="mb-3 font-medium">Section access</legend>
      {workspaceFeatureKeys.filter(key=>key!=='staff' && key!=='integrations').map(key=>
        <FormSelect key={key} label={workspaceFeatures[key].label} name={key}
          value={levels[key] ?? ''} onValueChange={level=>setLevels({...levels,[key]:level})} options={options}/>)}
    </fieldset>
    {changed.filter(key=>['time','tasks','projects','campaigns','assets'].includes(key)).map(key=>{
      const table = key==='time'?'time_entries':key==='assets'?'workspace_assets':key
      return <fieldset key={key} className="flex flex-wrap gap-3 text-sm">
        <legend className="mb-1">Block actions for {workspaceFeatures[key].label}</legend>
        {['insert','update','delete'].map(verb=><label key={verb} className="flex items-center gap-2">
          <input type="checkbox" name={'block-'+key} value={table+'.'+verb}
            defaultChecked={group?.entries[key]?.blocked.includes(table+'.'+verb)}/>
          {verb==='insert'?'Create':verb==='update'?'Edit':'Delete'}</label>)}
      </fieldset>
    })}
    <p role="status" className="text-sm">{changed.length ? changed.map(key=>workspaceFeatures[key].label+' · '+levels[key]).join(', ') : 'All sections inherit existing permissions.'}</p>
    {!!group?.member_count && <p className="notice warning">Saving changes affects {group.member_count} assigned members immediately.</p>}
    {notice && <p role="alert" className="notice warning">{notice}</p>}
    <Button type="submit" disabled={pending || !changed.length}>{pending?'Saving…':'Save group'}</Button>
  </form>
}

export function GroupChoices({groups,onSelect}:{groups:PermissionGroup[];onSelect?:(ids:string[])=>void}) {
  const [selection,setSelection] = useState(()=>groups.filter(group=>group.assigned).map(group=>group.id))
  if (!groups.length) return null
  return <fieldset className="col-span-full grid gap-2">
    <legend className="font-medium">Permission groups</legend>
    <p className="text-sm text-muted-foreground">Select any combination. A group replaces the level from the role for its sections, so it can also lower it. For an Admin it only blocks single actions. Blocks take priority. Groups cannot grant ownership, workspace deletion, staff administration or access to integration credentials.</p>
    {groups.map(group=><label key={group.id} className="flex min-w-0 items-center gap-2 text-sm">
      <input type="checkbox" name="group" value={group.id+'/'+group.revision} checked={selection.includes(group.id)}
        onChange={e=>{
          const next = e.target.checked ? [...selection,group.id] : selection.filter(id=>id!==group.id)
          setSelection(next)
          onSelect?.(next)
        }}/>
      <span className="min-w-0 wrap-anywhere"><bdi>{group.name}</bdi> {group.purpose && <small>{group.purpose}</small>}</span>
    </label>)}
  </fieldset>
}

export function GroupAssignment({wid,member,groups}:{wid:string;member:string;groups:PermissionGroup[]}) {
  const previous = Object.fromEntries(groups.filter(g=>g.assigned).map(g=>[g.id,g.revision]))
  const [selection,setSelection] = useState(Object.keys(previous))
  const [state,submit,pending] = useFormAction(changeGroups.bind(null,wid,member,previous),{})
  const current = [...selection].sort().join(',')
  const preview = state.selection===current && state.preview
  // React resets action forms on success. Preview must preserve exactly the
  // checked controls that the next submission will serialize.
  return <form action={submit} onReset={event=>event.preventDefault()}
    className="panel grid gap-3 p-4" aria-label="Member permission groups">
    <GroupChoices groups={groups} onSelect={setSelection}/>
    <p className="text-sm text-muted-foreground">Preview the resulting section access. Removing a group can restore blocked permissions.</p>
    {state.error && <p className="notice warning" role="alert">{state.error}</p>}
    {preview && <ul className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-3" aria-label="Effective permissions">
      {preview.map(row=><li key={row.feature}><strong>{isWorkspaceFeature(row.feature)?workspaceFeatures[row.feature].label:row.feature}</strong>
        {' · '}{row.allowed ? row.access_level : 'Blocked'}<small className="block text-muted-foreground">{row.source}</small></li>)}
    </ul>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" name="intent" value="preview" variant="outline" disabled={pending}>Preview permissions</Button>
      {preview && current!==Object.keys(previous).sort().join(',') && <Button type="submit" name="intent" value="save" disabled={pending}>Save group assignments</Button>}
    </div>
  </form>
}
