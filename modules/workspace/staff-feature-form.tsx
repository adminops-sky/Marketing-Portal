'use client'

import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { useFormStatus } from 'react-dom'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useFormAction } from '@/hooks/use-form-action'
import { workspaceFeatures, type WorkspaceFeature } from './features'
import type { WorkspaceAccessLevel } from './session'
import { updateMemberFeatures } from './staff-actions'
import { SectionAccessRow } from './section-access-row'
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

/** What the role or a permission group takes away from the saved choice. The row carries what the person really has. */
function taken(row: MemberFeatureAccess) {
  if (row.override === false) return ''
  if (!row.allowed) return row.override ? 'blocks this section' : ''
  return row.access_level === (row.level_override ?? row.default_level) ? '' : 'limits this section to '+levels[row.access_level]
}

function SaveFeatures({ changed }: { changed: boolean }) {
  const { pending } = useFormStatus()
  return <Button type="submit" size="lg" disabled={pending || !changed}>{pending ? 'Saving…' : 'Save permissions'}</Button>
}

export function StaffFeatureForm({ workspace, member, staffRole, canSetLevels, rows, functions }: {
  workspace: string; member: string; staffRole: boolean; canSetLevels: boolean; rows: MemberFeatureAccess[]
  functions: {section:string;target:string;label:string;blocked:string[]}[]
}) {
  const [state, submit] = useFormAction(async (previous,form) => {
    const result = await updateMemberFeatures(workspace,member,previous,form)
    // The page reloads this form with the saved settings, so a message inside it would disappear.
    if (result.saved) toast.success('Permissions saved.')
    return result
  },{} as Awaited<ReturnType<typeof updateMemberFeatures>>)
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
      const { label } = workspaceFeatures[row.feature]
      const choice = choices[row.feature] ?? toChoice(row.override)
      const blocked = choice === 'block' || (choice === toChoice(row.override) && !row.allowed)
      const limit = taken(row)
      const controls = functions.filter(fn => fn.section === row.feature)
      const actionAllowed = (target:typeof controls[number],op:typeof operations[number][0]) =>
        !(actionChanges[target.target+'.'+op] ?? target.blocked.includes(op))
      const allowedActions = controls.reduce((count,fn)=>count+operations.filter(([op])=>actionAllowed(fn,op)).length,0)
      return <SectionAccessRow key={row.feature} feature={row.feature} blocked={blocked} blockedLabel={staffRole ? 'View' : undefined} readout={levels[row.access_level]}
        visibility={{
          name:row.feature,value:choice,onValueChange:value=>setChoices(previous=>({...previous,[row.feature]:value as Choice})),
          options:[
            {value:'default',label:row.override===null ? 'Default ('+(row.allowed ? 'allowed)' : 'blocked)') : 'Default'},
            {value:'allow',label:'Allow access',disabled:row.feature==='staff' && !staffRole},
            // An Admin can always read a section, so a block leaves them viewing it.
            {value:'block',label:staffRole ? 'Limit to viewing' : 'Block access'},
          ],
        }}
        level={canSetLevels ? {
          name:row.feature+'-level',value:sectionLevels[row.feature] ?? row.level_override ?? 'default',
          onValueChange:value=>setSectionLevels(previous=>({...previous,[row.feature]:value})),
          options:[{value:'default',label:'Default ('+levels[row.default_level]+')'},
            ...Object.entries(levels).map(([value,label])=>({value,label}))],
        } : undefined}>
        {limit && <p className="m-0 px-4 pb-3 text-xs text-muted-foreground">The role or a permission group {limit}.</p>}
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
      </SectionAccessRow>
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
    </footer>
  </form>
}
