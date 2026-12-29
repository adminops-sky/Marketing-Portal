'use client'

import dynamic from 'next/dynamic'
import { useActionState, useState } from 'react'
import { SlidersHorizontal, Sparkles } from 'lucide-react'
import { Field } from '@/components/fields'
import { Submit } from '@/components/submit'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Textarea } from '@/components/ui/textarea'
import { connectionLost } from '@/lib/connection-lost'
import type { AdvisorSettings } from './management-advice'
import { DetailSheet } from './detail-sheet'
import { editAdvisorSettings, generateManagementAdvice } from './management-advice-action'
import styles from './command-center.module.css'

const AdvisorResults = dynamic(() => import('./advisor-results'), {
  loading: () => <p className="text-sm" role="status">Loading decisions…</p>,
})

type Feedback = { error?:string; message?:string | null }
type Props = { workspace:string; query:Record<string,string>; period:string; canConfigure:boolean }

export function ManagementAdvisor({workspace,query,period,canConfigure}:Props) {
  const [settings,setSettings] = useState<AdvisorSettings>()
  const [revision,setRevision] = useState(0)
  const [open,setOpen] = useState(false)
  const [{error,message},update,saving] = useActionState(async (_:Feedback,form:FormData):Promise<Feedback> => {
    const response = await editAdvisorSettings(workspace,form).catch(error=>({error:connectionLost(error)}))
    if ('error' in response) return {error:response.error}
    if (response.message) setRevision(value=>value+1)
    setSettings(response.settings)
    setOpen(true)
    return {message:response.message}
  },{})
  const feedback = error ?? message
  const [advice,generate,pending] = useActionState(async () => ({
    result:await generateManagementAdvice(workspace,query).catch(error=>({error:connectionLost(error)})), revision,
  }),null)
  const result = advice?.revision===revision ? advice.result : null
  return <DetailSheet title="Management advisor" label={<><Sparkles aria-hidden="true"/>Ask advisor</>}
    description={'Up to three actions for '+period+', based on your team access.'}>
    <div className={styles.advisorHeader}>
      <form action={generate}><Button type="submit" size="lg" disabled={pending || saving}>
        {pending ? 'Reviewing…' : result && 'suggestions' in result ? 'Refresh advice' : 'Get advice'}
      </Button></form>
      {canConfigure && <form action={update}>
        <Button variant="outline" size="lg" name="intent" value="load" disabled={saving || pending}
          aria-expanded={open} aria-controls="advisor-settings" type={settings?'button':'submit'}
          onClick={settings ? ()=>setOpen(!open) : undefined}>
          <SlidersHorizontal aria-hidden="true"/>{saving && !settings ? 'Loading…' : 'Advisor settings'}
        </Button>
      </form>}
    </div>
    {canConfigure && <div id="advisor-settings" hidden={!open}>
      {settings && <AdvisorEditor settings={settings} update={update} disabled={pending || saving} refused={!!error}/>}
    </div>}
    {feedback && (open || !settings) && <p className="text-sm" role="status">{feedback}</p>}
    <div aria-busy={pending}>
      {result && 'error' in result && <p className="text-sm" role="status">{result.error}</p>}
      {result && 'suggestions' in result && <AdvisorResults result={result}/>}
    </div>
  </DetailSheet>
}

function AdvisorEditor({settings,update,disabled,refused}:{
  settings:AdvisorSettings; update:(form:FormData)=>void; disabled:boolean; refused:boolean
}) {
  const [instructions,setInstructions] = useState(settings.instructions)
  const [criteria,setCriteria] = useState(settings.criteria)
  return <div className="grid gap-3 border-b pb-4">
    <p className="text-sm text-muted-foreground" id="advisor-guidance">
      Workspace guidance is shared with task managers and sent to the configured AI provider. Leave out names, secrets and client data.
      The provider can only select actions supported by your evidence.
    </p>
    <form action={update} onReset={event=>{ if (refused) event.preventDefault() }}>
      <fieldset disabled={disabled} className="grid min-w-0 gap-3 md:grid-cols-2">
        <Field label="System prompt">
          <Textarea name="instructions" rows={3} maxLength={1200} value={instructions} dir="auto"
            onChange={event=>setInstructions(event.target.value)} aria-describedby="advisor-guidance"
            placeholder="Prefer actions the team can take this week."/>
        </Field>
        <Field label="Decision criteria">
          <Textarea name="criteria" rows={3} maxLength={800} value={criteria} dir="auto"
            onChange={event=>setCriteria(event.target.value)} aria-describedby="advisor-guidance"
            placeholder="Prioritize overdue work waiting for a reviewer."/>
        </Field>
        <FormSelect name="priority" label="KPI priority" disabled={disabled} defaultValue={settings.priority}
          options={[{value:'balanced',label:'Balanced'},{value:'backlog',label:'Overdue backlog'},
            {value:'delivery',label:'On-time delivery'},{value:'review',label:'Review turnaround'}]}/>
        <div className="self-end md:justify-self-end"><Submit name="intent" value="save">Save instructions</Submit></div>
      </fieldset>
    </form>
    <form action={update} className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
      <p className="text-sm">KPI evidence is {settings.pilot?'enabled':'paused'}. Priority also applies to metric-based guidance.</p>
      <Button type="submit" variant="outline" disabled={disabled} name="intent" value={settings.pilot?'pause':'enable'}>
        {settings.pilot?'Pause KPI evidence':'Enable KPI evidence'}
      </Button>
    </form>
  </div>
}
