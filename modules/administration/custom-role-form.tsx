'use client'

import Link from 'next/link'
import { BriefcaseBusiness, Eye, FolderOpen, Pencil, Radar, ShieldCheck } from 'lucide-react'
import { useActionState, useState } from 'react'
import { Field } from '@/components/fields'
import { Submit } from '@/components/submit'
import { buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormSelect } from '@/components/ui/filter-select'
import type { BuiltinRoleOption } from '@/modules/workspace/contracts'
import { workspaceFeatureKeys, workspaceFeatures, type WorkspaceFeature } from '@/modules/workspace/features'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { renameBuiltinRole, saveBuiltinRolePermissions, saveCustomRole, setBuiltinRoleArchived } from './custom-role-actions'
import { customRoleAccessLabels, customRoleFeatures, type CustomRole } from './custom-role-permissions'

const accessOptions = [
  { value:'view', icon:Eye, description:'Read the selected sections.' },
  { value:'editor', icon:Pencil, description:'Read, update assigned tasks, and track personal time.' },
  { value:'full', icon:ShieldCheck, description:'Create and manage work with Marketing Manager permissions.' },
] as const

const featureGroups = [
  { name:'Work and delivery', icon:BriefcaseBusiness, features:['projects','tasks','campaigns','time'] },
  { name:'Intelligence', icon:Radar, features:['portfolio','listening','reports'] },
  { name:'Workspace resources', icon:FolderOpen, features:['accounts','assets','team'] },
] as const satisfies ReadonlyArray<{ name:string; icon:typeof Eye; features:readonly WorkspaceFeature[] }>

export function CustomRoleForm({ workspace, role }: { workspace: string; role?: CustomRole }) {
  const [message, submit] = useActionState(saveCustomRole.bind(null,workspace,role?.role_id ?? null),'')
  const [name, setName] = useState(role?.name ?? '')
  const [access, setAccess] = useState<CustomRole['access_level']>(role?.access_level ?? 'view')
  const [enabled, setEnabled] = useState(role?.features ?? [])
  const allSelected = enabled.length === customRoleFeatures.length

  return <form className="panel max-w-6xl" action={submit}>
    <div className="grid gap-5 p-4 sm:p-6">
      <div className="max-w-md">
        <Field label="Role name">
          <Input name="name" value={name} onChange={event=>setName(event.target.value)} required maxLength={60}/>
        </Field>
      </div>
      <fieldset className="min-w-0">
        <legend className="mb-2 text-sm font-semibold">Access level</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {accessOptions.map(({value,icon:Icon,description})=><label key={value}
            className="flex cursor-pointer items-start gap-3 border bg-background p-3 transition-colors hover:border-foreground/40 has-checked:border-primary has-checked:bg-primary/5 has-focus-visible:ring-2 has-focus-visible:ring-ring">
            <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true"/>
            <span className="grid flex-1 gap-1">
              <span className="text-sm font-medium">{customRoleAccessLabels[value]}</span>
              <span className="text-xs leading-relaxed text-muted-foreground">{description}</span>
            </span>
            <input type="radio" name="access" value={value} checked={access===value}
              onChange={()=>setAccess(value)} className="mt-0.5 size-4! min-h-4! shrink-0 p-0! accent-primary"/>
          </label>)}
        </div>
      </fieldset>
    </div>
    <section aria-labelledby="section-permissions" className="grid gap-4 border-t p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="section-permissions" className="text-base font-semibold">Section permissions</h2>
          <p className="mt-1 text-sm text-muted-foreground">Staff management and Integrations are reserved for built-in roles.</p>
        </div>
        <button type="button" className={buttonVariants({variant:'outline',size:'sm'})}
          onClick={()=>setEnabled(allSelected ? [] : [...customRoleFeatures])}>
          {allSelected ? 'Clear selection' : 'Select all sections'}
        </button>
      </div>
      <div className="grid gap-3 lg:grid-cols-3">
        {featureGroups.map(({name,icon:Icon,features})=><fieldset key={name} className="min-w-0 border bg-background px-2 pb-2">
          <legend className="ms-1 px-2 text-sm font-medium"><span className="inline-flex items-center gap-2">
            <Icon className="size-4 text-muted-foreground" aria-hidden="true"/>{name}
          </span></legend>
          <div className="grid gap-1">
            {features.map(feature=>{
              const { label, description } = workspaceFeatures[feature]
              return <label key={feature}
                className="flex min-h-14 cursor-pointer items-start gap-3 border border-transparent px-2 py-2 transition-colors hover:bg-muted has-checked:border-primary/25 has-checked:bg-primary/5">
                <input type="checkbox" className="mt-0.5 size-4! min-h-4! shrink-0 p-0! accent-primary" name="feature" value={feature}
                  checked={enabled.includes(feature)} onChange={event=>{
                    const checked = event.currentTarget.checked
                    setEnabled(current=>checked ? [...current,feature] : current.filter(item=>item!==feature))
                  }}/>
                <span className="grid gap-0.5">
                  <span className="text-sm font-medium">{label}</span>
                  <span className="text-xs leading-relaxed text-muted-foreground">{description}</span>
                </span>
              </label>
            })}
          </div>
        </fieldset>)}
      </div>
    </section>
    <footer className="grid gap-3 border-t px-4 py-4 sm:px-6">
      {message && <p role="alert" className="notice warning">{message}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="text-sm tabular-nums text-muted-foreground">{enabled.length} of {customRoleFeatures.length} sections selected</p>
        <div className="flex flex-wrap items-center gap-2">
          <Link className={buttonVariants({variant:'outline',size:'lg'})} href={workspaceViewPath(workspace,'roles')}>Cancel</Link>
          <Submit>{role ? 'Save role' : 'Create role'}</Submit>
        </div>
      </div>
    </footer>
  </form>
}


export function BuiltinRoleForm({ workspace, role }: { workspace:string; role:BuiltinRoleOption }) {
  const [message, submit] = useActionState(renameBuiltinRole.bind(null,workspace,role.code),'')
  const [archiveMessage, restore] = useActionState(setBuiltinRoleArchived.bind(null,workspace,role.code,false),'')
  const [name, setName] = useState(role.name)

  return <div className="grid max-w-2xl gap-4">
    <form className="panel grid gap-4 p-4 sm:p-6" action={submit}>
      <Field label="Role name">
        <Input name="name" value={name} onChange={event=>setName(event.target.value)} required maxLength={60}/>
      </Field>
      {message && <p role="alert" className="notice warning">{message}</p>}
      <div className="flex flex-wrap gap-2">
        <Submit>Save role</Submit>
        <Link className={buttonVariants({variant:'outline',size:'lg'})} href={workspaceViewPath(workspace,'roles')}>Cancel</Link>
      </div>
    </form>
    {role.archived && <form className="panel grid gap-3 p-4 sm:p-6" action={restore}>
      <p className="text-sm text-muted-foreground">Restore this role to make it available for new assignments and invitations.</p>
      {archiveMessage && <p role="alert" className="notice warning">{archiveMessage}</p>}
      <div><Submit secondary>Restore role</Submit></div>
    </form>}
  </div>
}

export function BuiltinRolePermissions({workspace,role,sections,readOnly}:{
  workspace:string; role:BuiltinRoleOption; sections:Record<string,boolean>; readOnly:boolean
}) {
  const [message, submit] = useActionState(saveBuiltinRolePermissions.bind(null,workspace,role.code),'')
  return <form action={submit} className="panel min-w-0" aria-labelledby="builtin-permissions-title">
    <header className="panel-header">
      <div><h2 id="builtin-permissions-title">Permissions and privileges</h2>
        <p>Applies to members with this built-in role in this workspace. Reporting hierarchy and ownership rules still apply.</p></div>
    </header>
    <div className="grid gap-4 px-4 pb-4 sm:px-6">
      <label className="flex items-start gap-3 border bg-background p-3">
        <input type="checkbox" name="read_only" value="yes" defaultChecked={readOnly} className="mt-0.5 size-4! min-h-4! shrink-0 p-0! accent-primary"/>
        <span><strong className="block text-sm">Limit this role to viewing</strong>
          <small className="text-muted-foreground">Disable changes and stop active timers for members using this role.</small></span>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        {workspaceFeatureKeys.map(feature=><div className="grid gap-1 border bg-background p-3" key={feature}>
          <FormSelect label={workspaceFeatures[feature].label} name={feature}
            defaultValue={sections[feature]===true?'allow':sections[feature]===false?'block':'inherit'}
            options={[
              {value:'inherit',label:'Use existing access'},
              ...(feature!=='staff' || role.code==='admin' ? [{value:'allow',label:'Allow where eligible'}] : []),
              {value:'block',label:'Block for this role'},
            ]}/>
          <small className="text-muted-foreground">{workspaceFeatures[feature].description}</small>
        </div>)}
      </div>
      {message && <p role="alert" className="notice warning">{message}</p>}
      <div><Submit>Save permissions</Submit></div>
    </div>
  </form>
}
