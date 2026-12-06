'use client'

import { ChevronDown, LockKeyhole } from 'lucide-react'
import { FormSelect } from '@/components/ui/filter-select'
import { useActionState, useState } from 'react'
import { useFormStatus } from 'react-dom'
import { Button } from '@/components/ui/button'
import { workspaceFeatures, type WorkspaceFeature } from './features'
import type { WorkspaceAccessLevel } from './session'
import { updateMemberFeatures } from './staff-actions'
import styles from './staff.module.css'

type MemberFeatureAccess = {
  feature: WorkspaceFeature
  allowed: boolean
  override: boolean | null
  access_level: WorkspaceAccessLevel
  level_override: WorkspaceAccessLevel | null
  default_level: WorkspaceAccessLevel
}

const operations = [['insert','Create'],['update','Edit'],['delete','Delete']] as const
const levels = {view:'View',editor:'Editor',full:'Full access'} as const

type Choice = 'default' | 'allow' | 'block'
const toChoice = (override: boolean | null): Choice => override === null ? 'default' : override ? 'allow' : 'block'

function SaveFeatures({ changed }: { changed: boolean }) {
  const { pending } = useFormStatus()
  return <Button type="submit" size="lg" disabled={pending || !changed}>{pending ? 'Saving…' : 'Save permissions'}</Button>
}

export function StaffFeatureForm({ workspace, member, staffRole, canSetLevels, rows, functions }: {
  workspace: string; member: string; staffRole: boolean; canSetLevels: boolean; rows: MemberFeatureAccess[]
  functions: {section:string;target:string;label:string;blocked:string[]}[]
}) {
  const [state, submit] = useActionState(updateMemberFeatures.bind(null,workspace,member),{})
  const [choices, setChoices] = useState<Partial<Record<WorkspaceFeature, Choice>>>({})
  const [sectionLevels,setSectionLevels] = useState<Partial<Record<WorkspaceFeature,string>>>({})
  const [actionChanges,setActionChanges] = useState<Record<string,boolean>>({})
  const actionsChanged = functions.some(fn=> operations.some(([op])=>{
    const key = fn.target+'.'+op
    return key in actionChanges && actionChanges[key] !== fn.blocked.includes(op)
  }))
  const changed = actionsChanged || rows.some(row =>
    (choices[row.feature] ?? toChoice(row.override)) !== toChoice(row.override) ||
    (sectionLevels[row.feature] ?? row.level_override ?? 'default') !== (row.level_override ?? 'default'))

  return <form action={submit} className={"panel "+styles.permissions} aria-label="Feature permissions">
    <header className="panel-header">
      <div><h2>Section access</h2><p>Set which sections this member can open and what they can do in each one.</p></div>
    </header>
    {rows.map(row => {
      const { label, description } = workspaceFeatures[row.feature]
      const choice = choices[row.feature] ?? toChoice(row.override)
      const fieldId = 'permission-'+row.feature
      const blocked = choice === 'block' || (choice === 'default' && row.override === null && !row.allowed)
      const controls = functions.filter(fn => fn.section === row.feature)
      const actionAllowed = (target:typeof controls[number],op:typeof operations[number][0]) =>
        !(actionChanges[target.target+'.'+op] ?? target.blocked.includes(op))
      const allowedActions = controls.reduce((count,fn)=>count+operations.filter(([op])=>actionAllowed(fn,op)).length,0)
      return <section key={row.feature} className={styles.permissionSection} aria-labelledby={fieldId+'-heading'}>
        <div className={styles.permissionRow}>
        <div className={styles.permissionSectionTitle}>
          <h3 id={fieldId+'-heading'}>{label}</h3>
          <p id={fieldId+'-description'}>{description}</p>
        </div>
        <FormSelect id={fieldId} label="Visibility" aria-label={label+' visibility'} name={row.feature} value={choice} aria-describedby={fieldId+'-description'}
          onValueChange={value=>setChoices(previous=>({...previous,[row.feature]:value as Choice}))}
          options={[
            {value:'default',label:row.override===null ? (row.allowed ? 'Role default (allowed)' : 'Role default (blocked)') : 'Role default'},
            {value:'allow',label:'Allow access',disabled:row.feature==='staff' && !staffRole},
            {value:'block',label:'Block access'},
          ]}/>
        {canSetLevels && blocked ? <div className="field"><span>Access level</span>
          <span className={styles.permissionReadout}><LockKeyhole size={14} aria-hidden="true"/>Blocked</span>
          <input type="hidden" name={row.feature+'-level'} value={sectionLevels[row.feature] ?? row.level_override ?? 'default'}/>
        </div> : canSetLevels ? <FormSelect label="Access level" aria-label={label+' access level'} name={row.feature+'-level'}
          value={sectionLevels[row.feature] ?? row.level_override ?? 'default'}
          onValueChange={value=>setSectionLevels(previous=>({...previous,[row.feature]:value}))}
          options={[{value:'default',label:'Default ('+levels[row.default_level]+')'},
            ...Object.entries(levels).map(([value,label])=>({value,label}))]}/>
          : <div className="field"><span>Access level</span><span className={styles.permissionReadout}>
            {blocked ? <><LockKeyhole size={14} aria-hidden="true"/>Blocked</> : levels[row.access_level]}
          </span></div>}
      </div>
        {canSetLevels && controls.length > 0 && !blocked && <details className={styles.permissionActions}>
          <summary>
            <span>Function access</span>
            <small>{allowedActions} of {controls.length*operations.length} allowed</small>
            <ChevronDown size={16} aria-hidden="true"/>
          </summary>
          <div className={styles.permissionGroups}>
            {controls.map(fn=><fieldset key={fn.target} className={styles.permissionGroup}>
              <legend className={controls.length===1 && fn.label===label ? 'sr-only' : undefined}>{fn.label}</legend>
              <div className={styles.permissionChoices}>
                {operations.map(([op,verb])=><label key={op}>
                  <input type="checkbox" checked={actionAllowed(fn,op)} aria-label={verb+' '+fn.label}
                    onChange={event=>{
                      const denied = !event.currentTarget.checked
                      setActionChanges(previous=>({...previous,[fn.target+'.'+op]:denied}))
                    }}/>
                  <span>{verb}</span>
                </label>)}
              </div>
            </fieldset>)}
          </div>
        </details>}
      </section>
    })}
    {functions.flatMap(fn=>operations.flatMap(([op])=>{
      const key = fn.target+'.'+op
      return key in actionChanges && actionChanges[key] !== fn.blocked.includes(op)
        ? [<input key={key} type="hidden" name={'function:'+key} value={actionChanges[key]?'block':'inherit'}/>] : []
    }))}
    <footer className={styles.permissionsFooter}>
      <SaveFeatures changed={changed}/>
      {changed && <Button type="button" variant="ghost" size="lg" onClick={()=>{setChoices({});setSectionLevels({});setActionChanges({})}}>Reset changes</Button>}
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      {state.saved && !changed && <p role="status" className="text-sm text-muted-foreground">Permissions saved.</p>}
    </footer>
  </form>
}
