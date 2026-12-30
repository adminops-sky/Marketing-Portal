'use client'

import Link from 'next/link'
import { useState } from 'react'
import { Field } from '@/components/fields'
import { Submit } from '@/components/submit'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormSelect } from '@/components/ui/filter-select'
import { useFormAction } from '@/hooks/use-form-action'
import type { BuiltinRoleOption } from '@/modules/workspace/contracts'
import { workspaceFeatureKeys, type WorkspaceFeature } from '@/modules/workspace/features'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { SectionAccessRow } from '@/modules/workspace/section-access-row'
import styles from '@/modules/workspace/staff.module.css'
import { renameBuiltinRole, saveBuiltinRolePermissions, saveCustomRole, setBuiltinRoleArchived } from './custom-role-actions'
import { customRoleAccessLabels, customRoleAccessLevels, customRoleFeatures, customRoleKinds } from './custom-role-permissions'
import { type BuiltinRoleEditor, type CustomRoleEditor } from './custom-role-editor'

const levelOptions = customRoleAccessLevels.map(value=>({value,label:customRoleAccessLabels[value]}))
const kindOptions = customRoleAccessLevels.map(value=>({value,label:customRoleKinds[value].label}))
const customVisibility = [{value:'allow',label:'Allow access'},{value:'block',label:'Block access'}]
const protectedVisibility = [{value:'block',label:'Reserved for built-in roles'}]

export function CustomRoleForm({workspace,roleId,role}:{
  workspace:string;roleId?:string;role?:CustomRoleEditor
}) {
  const [message,submit]=useFormAction(saveCustomRole.bind(null,workspace,roleId??null,role??null),'')
  const [name,setName]=useState(role?.name??'')
  const [access,setAccess]=useState(role?.access??'view')
  const [enabled,setEnabled]=useState<WorkspaceFeature[]>(role?.features??[])
  const [levels,setLevels]=useState<Record<string,string>>(role?.levels??{})
  const ceiling=customRoleAccessLevels.indexOf(access)
  const allowedLevels=levelOptions.slice(0,ceiling+1)
  return <form className={'panel max-w-5xl '+styles.permissions} action={submit}>
    <div className="grid gap-3 px-4 py-4 sm:grid-cols-2">
      <Field label="Role name"><Input name="name" value={name} onChange={event=>setName(event.target.value)} required maxLength={60}/></Field>
      <FormSelect label="Works like" name="access" options={kindOptions} value={access} aria-describedby="custom-role-kind"
        onValueChange={value=>{
          const next=customRoleAccessLevels.find(level=>level===value)
          if (next) setAccess(next)
        }}/>
      <small id="custom-role-kind" className="text-muted-foreground sm:col-span-2">{customRoleKinds[access].help}</small>
    </div>
    <header className="panel-header border-t border-border">
      <div><h2>Section access</h2>
        <p>Choose the sections members can open. A section can have a lower access level than the default.</p></div>
      <Button type="button" variant="outline" onClick={()=>setEnabled(enabled.length===customRoleFeatures.length?[]:[...customRoleFeatures])}>
        {enabled.length===customRoleFeatures.length?'Block all sections':'Allow eligible sections'}
      </Button>
    </header>
    {workspaceFeatureKeys.map(feature=>{
      const eligible=feature!=='integrations' && feature!=='staff'
      const allowed=eligible && enabled.includes(feature)
      const selected=allowedLevels.some(option=>option.value===levels[feature])?levels[feature]:'default'
      return <SectionAccessRow key={feature} feature={feature} blocked={!allowed}
        visibility={{
          name:eligible?feature:undefined,value:allowed?'allow':'block',disabled:!eligible,
          options:eligible?customVisibility:protectedVisibility,
          onValueChange:value=>setEnabled(current=>value==='allow'?[...new Set([...current,feature])]:current.filter(key=>key!==feature)),
        }}
        level={eligible?{
          name:feature+'-level',value:selected,
          // The CRM role decides what someone does in the CRM, so the ceiling of a workspace role does not limit it.
          options:[{value:'default',label:feature.startsWith('crm_')?'As the CRM role allows':'Default ('+customRoleAccessLabels[access]+')'},...allowedLevels],
          onValueChange:value=>setLevels(current=>({...current,[feature]:value})),
        }:undefined}/>
    })}
    <footer className={styles.permissionsFooter}>
      <Submit>{role?'Save role':'Create role'}</Submit>
      <Link className={buttonVariants({variant:'outline',size:'lg'})} href={workspaceViewPath(workspace,'roles')}>Cancel</Link>
      {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
    </footer>
  </form>
}

export function BuiltinRoleForm({ workspace, role }: { workspace:string; role:BuiltinRoleOption }) {
  const [message, submit] = useFormAction(renameBuiltinRole.bind(null,workspace,role.code),'')
  const [archiveMessage, restore] = useFormAction(setBuiltinRoleArchived.bind(null,workspace,role.code,false),'')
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

export function BuiltinRolePermissions({workspace,role,policy}:{
  workspace:string;role:BuiltinRoleOption;policy:BuiltinRoleEditor
}) {
  const [message,submit]=useFormAction(saveBuiltinRolePermissions.bind(null,workspace,role.code,policy),'')
  const [sections,setSections]=useState(policy.sections)
  const [levels,setLevels]=useState<Record<string,string>>(policy.levels)
  const [readOnly,setReadOnly]=useState(policy.readOnly)
  return <form action={submit} className={'panel min-w-0 '+styles.permissions} aria-labelledby="builtin-permissions-title">
    <header className="panel-header">
      <div><h2 id="builtin-permissions-title">Section access</h2>
        <p>{role.code==='admin' ? 'Admins can always view every workspace section. Blocking a section limits them to viewing it.'
          : 'Applies to this built-in role in this workspace. Section levels can limit existing access. Reporting scope stays the same.'}</p></div>
    </header>
    <label className="flex items-start gap-3 border-t border-border bg-background px-4 py-3">
      <input type="checkbox" name="read_only" value="yes" checked={readOnly} onChange={event=>setReadOnly(event.target.checked)}
        className="mt-0.5 size-4! min-h-4! shrink-0 p-0! accent-primary"/>
      <span><strong className="block text-sm">Limit this role to viewing</strong>
        <small className="text-muted-foreground">Disable changes in all sections outside the CRM and stop active timers for affected members.</small></span>
    </label>
    {workspaceFeatureKeys.map(feature=>{
      const configured=sections[feature]
      const restricted=feature==='staff' && role.code!=='admin'
      return <SectionAccessRow key={feature} feature={feature} blocked={restricted || configured===false} blockedLabel={role.code==='admin' ? 'View' : undefined}
        visibility={{
          name:feature,value:configured===true?'allow':configured===false?'block':'inherit',
          options:[
            {value:'inherit',label:'Use existing visibility'},
            ...(!restricted?[{value:'allow',label:'Allow where eligible'}]:[]),
            {value:'block',label:role.code==='admin' ? 'Limit to viewing' : 'Block access'},
          ],
          onValueChange:value=>setSections(current=>{
            const next={...current}
            if (value==='inherit') delete next[feature]
            else next[feature]=value==='allow'
            return next
          }),
        }}
        level={{
          name:feature+'-level',value:levels[feature]??'default',
          options:[{value:'default',label:'Use existing level'},...levelOptions],
          onValueChange:value=>setLevels(current=>({...current,[feature]:value})),
        }}/>
    })}
    <footer className={styles.permissionsFooter}>
      <Submit>Save permissions</Submit>
      <Button type="button" variant="outline" onClick={()=>{setSections({});setLevels({});setReadOnly(false)}}>Restore defaults</Button>
      {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
    </footer>
  </form>
}
