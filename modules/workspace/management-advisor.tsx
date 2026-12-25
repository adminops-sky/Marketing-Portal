'use client'

import dynamic from 'next/dynamic'
import { useActionState, useState } from 'react'
import { ChartNoAxesCombined, SlidersHorizontal } from 'lucide-react'
import { Field } from '@/components/fields'
import { Submit } from '@/components/submit'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import type { AdvisorSettings } from './management-advice'
import { editAdvisorSettings, generateManagementAdvice } from './management-advice-action'
import styles from './command-center.module.css'

const AdvisorResults = dynamic(() => import('./advisor-results'), {
  loading: () => <p className="p-4 text-sm" role="status">Loading decisions…</p>,
})

type Props = { workspace:string; query:Record<string,string>; canConfigure:boolean }

export function ManagementAdvisor({workspace,query,canConfigure}:Props) {
  const [settings,setSettings] = useState<AdvisorSettings>()
  const [revision,setRevision] = useState(0)
  const [open,setOpen] = useState(false)
  const [feedback,update,saving] = useActionState(async (_:string | null,form:FormData) => {
    const response = await editAdvisorSettings(workspace,form)
    if ('error' in response) return response.error
    if (response.message) setRevision(value=>value+1)
    setSettings(response.settings)
    setOpen(true)
    return response.message
  },null)
  const [advice,generate,pending] = useActionState(async () => ({
    result:await generateManagementAdvice(workspace,query), revision,
  }),null)
  const result = advice?.revision===revision ? advice.result : null
  return <section className="panel" aria-labelledby="management-advisor-heading">
    <header className={'panel-header ' + styles.advisorHeader}>
      <div>
        <h2 id="management-advisor-heading"><ChartNoAxesCombined size={18} aria-hidden="true"/>AI management advisor</h2>
        <p>Review up to three actions based on the selected period and your team access.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {canConfigure && <form action={update}>
          <Button variant="outline" size="lg" name="intent" value="load" disabled={saving || pending}
            aria-expanded={open} aria-controls="advisor-settings" type={settings?'button':'submit'}
            onClick={settings ? ()=>setOpen(!open) : undefined}>
            <SlidersHorizontal aria-hidden="true"/>{saving && !settings ? 'Loading…' : 'Advisor settings'}
          </Button>
        </form>}
        <form action={generate}><Button type="submit" size="lg" disabled={pending || saving}>
          {pending ? 'Reviewing…' : result && 'suggestions' in result ? 'Refresh advice' : 'Get advice'}
        </Button></form>
      </div>
    </header>
    {canConfigure && <div id="advisor-settings" hidden={!open}>
      {settings && <AdvisorEditor settings={settings} update={update} disabled={pending || saving}/>}
    </div>}
    {feedback && (open || !settings) && <p className="px-4 pb-3 text-sm" role="status">{feedback}</p>}
    <div aria-busy={pending}>
      {result && 'error' in result && <p className="px-4 py-3 text-sm" role="status">{result.error}</p>}
      {result && 'suggestions' in result && <AdvisorResults result={result}/>}
    </div>
  </section>
}

function AdvisorEditor({settings,update,disabled}:{
  settings:AdvisorSettings; update:(form:FormData)=>void; disabled:boolean
}) {
  const [instructions,setInstructions] = useState(settings.instructions)
  const [criteria,setCriteria] = useState(settings.criteria)
  return <div className="grid gap-3 px-4 pb-4">
    <p className="text-sm text-muted-foreground" id="advisor-guidance">
      Workspace guidance is shared with task managers and sent to the configured AI provider. Leave out names, secrets and client data.
      The provider can only select actions supported by your evidence.
    </p>
    <form action={update}>
      <fieldset disabled={disabled} className="grid min-w-0 gap-3 md:grid-cols-2">
        <Field label="System prompt">
          <textarea name="instructions" rows={3} maxLength={1200} value={instructions} dir="auto"
            onChange={event=>setInstructions(event.target.value)} aria-describedby="advisor-guidance"
            placeholder="Prefer actions the team can take this week."/>
        </Field>
        <Field label="Decision criteria">
          <textarea name="criteria" rows={3} maxLength={800} value={criteria} dir="auto"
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
