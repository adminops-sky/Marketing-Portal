'use client'

import { FormSelect } from '@/components/ui/filter-select'
import { useActionState, useState } from 'react'
import { useFormStatus } from 'react-dom'
import { Button } from '@/components/ui/button'
import { workspaceFeatures, type WorkspaceFeature } from './features'
import { updateMemberFeatures } from './staff-actions'

type MemberFeatureAccess = {
  feature: WorkspaceFeature
  allowed: boolean
  override: boolean | null
}

type Choice = 'default' | 'allow' | 'block'
const toChoice = (override: boolean | null): Choice => override === null ? 'default' : override ? 'allow' : 'block'

function SaveFeatures({ changed }: { changed: boolean }) {
  const { pending } = useFormStatus()
  return <Button type="submit" size="lg" disabled={pending || !changed}>{pending ? 'Saving…' : 'Save permissions'}</Button>
}

export function StaffFeatureForm({ workspace, member, staffRole, rows }: {
  workspace: string; member: string; staffRole: boolean; rows: MemberFeatureAccess[]
}) {
  const [state, submit] = useActionState(updateMemberFeatures.bind(null,workspace,member),{})
  const [choices, setChoices] = useState<Partial<Record<WorkspaceFeature, Choice>>>({})
  const changed = rows.some(row => choices[row.feature] !== undefined && choices[row.feature] !== toChoice(row.override))

  return <form action={submit} className="panel" aria-label="Feature permissions">
    <header className="panel-header border-b border-border">
      <div><h2>Section access</h2><p>Use the role default or set an individual exception.</p></div>
    </header>
    {rows.map(row => {
      const { label, description } = workspaceFeatures[row.feature]
      const choice = choices[row.feature] ?? toChoice(row.override)
      const fieldId = 'permission-'+row.feature
      return <div key={row.feature} className="grid items-center gap-2 border-b border-border px-4 py-3 sm:grid-cols-[minmax(0,1fr)_13rem]">
        <div>
          <span className="font-semibold">{label}</span>
          <p className="text-xs text-muted-foreground" id={fieldId+'-description'}>{description}</p>
        </div>
        <FormSelect id={fieldId} label={label} hideLabel name={row.feature} value={choice} aria-describedby={fieldId+'-description'}
          onValueChange={value=>setChoices(previous=>({...previous,[row.feature]:value as Choice}))}
          options={[
            {value:'default',label:row.override===null ? (row.allowed ? 'Role default (allowed)' : 'Role default (blocked)') : 'Role default'},
            {value:'allow',label:'Allow access',disabled:row.feature==='staff' && !staffRole},
            {value:'block',label:'Block access'},
          ]}/>
      </div>
    })}
    <footer className="sticky bottom-0 flex flex-wrap items-center gap-3 border-t border-border bg-card px-4 py-3">
      <SaveFeatures changed={changed}/>
      {changed && <Button type="button" variant="ghost" size="lg" onClick={()=>setChoices({})}>Reset changes</Button>}
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      {state.saved && !changed && <p role="status" className="text-sm text-muted-foreground">Permissions saved.</p>}
    </footer>
  </form>
}
