'use client'

import { CrmSummary } from './disclosure'
import { useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, Eye, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useJourney } from './use-journey'
import type { Config, FeedbackField, Field, Method, Pipeline } from './journey'
import { leadStages, phaseColors, phaseOf, phases, type Phase } from './stages'
import s from './config-editor.module.css'

type Props = {
  config: Config
  roles: { code: string; name: string }[]
  save: (config: Config) => void
  pending: boolean
  page: 'crmFields' | 'crmPipelines' | 'crmCalls' | 'crmFeedback'
}
type SettingsProps = { draft: Config; update: (patch: Partial<Config>) => void }
type Criterion = NonNullable<Pipeline['criteria']>[number]
const types = { text: 'Text', number: 'Number', date: 'Date', checkbox: 'Checkbox', select: 'Dropdown', multi: 'Multiple selections' }
const methods = { manual: 'Manual', criteria: 'Criteria-based', review: 'Manager approval', ai: 'AI-assisted' }
const outcomes = ['No answer', 'Connected', 'Interested', 'Not interested', 'Meeting scheduled']
const details = { note: 'Note', reason: 'Reason', due: 'Date and time', next: 'Next action' } as const

function replace<T>(items: T[], index: number, value: T) {
  return items.map((item, i) => i === index ? value : item)
}

function toggle<T>(items: T[], value: T) {
  return items.includes(value) ? items.filter(item => item !== value) : [...items, value]
}

function Order<T>({ items, index, label, change }: {
  items: T[]; index: number; label: string; change: (items: T[]) => void
}) {
  function move(to: number) {
    const result = [...items]
    result.splice(to, 0, ...result.splice(index, 1))
    change(result)
  }
  return <div className={s.order}>
    <Button type="button" variant="ghost" size="icon" aria-label={`Move ${label} up`} disabled={!index}
      onClick={() => move(index - 1)}><ArrowUp aria-hidden /></Button>
    <Button type="button" variant="ghost" size="icon" aria-label={`Move ${label} down`} disabled={index === items.length - 1}
      onClick={() => move(index + 1)}><ArrowDown aria-hidden /></Button>
  </div>
}

function Lines({ label, values, change }: { label: string; values?: string[]; change: (values: string[]) => void }) {
  return <label>{label}
    <textarea rows={3} value={values?.join('\n') ?? ''} onChange={e => change(e.target.value.split('\n'))} />
  </label>
}

function clean(values?: string[]) {
  return values?.map(v => v.trim()).filter(Boolean) ?? []
}

function options(field: Field) {
  if (field.type === 'checkbox') return ['true', 'false']
  if (field.type === 'select' || field.type === 'multi') return clean(field.choices)
}

function Comparison({ field, value, change }: { field: Field; value: string; change: (next: string) => void }) {
  const choices = options(field)
  return choices ? <select value={value} onChange={e => change(e.target.value)}>
    <option value="">Choose value</option>
    {choices.map((v, i) => <option key={i} value={v}>{field.type === 'checkbox' ? v === 'true' ? 'Checked' : 'Unchecked' : v}</option>)}
  </select> : <input type={field.type} step="any" value={value} onChange={e => change(e.target.value)} />
}

function RoleAccess({ roles, selected, label, change }: {
  roles: Props['roles']; selected: string[]; label: string; change: (codes: string[]) => void
}) {
  const codes = roles.map(r => r.code)
  return <fieldset>
    <legend>{label}</legend>
    <label className={s.check}><input type="checkbox" checked={!selected.length}
      onChange={() => change(selected.length ? [] : codes)} />All eligible roles</label>
    {roles.map(({ code, name }) => <label className={s.check} key={code}>
      <input type="checkbox" aria-label={`${label} · ${name}`} checked={!selected.length || selected.includes(code)}
        disabled={(selected.length === 1 && selected.includes(code)) || codes.length === 1}
        onChange={() => change(toggle(selected.length ? selected : codes, code))} />{name}
    </label>)}
  </fieldset>
}

function FieldEditor({ field, earlier, roles, published, edit }: {
  field: Field; earlier: Field[]; roles: Props['roles']; published: boolean; edit: (patch: Partial<Field>) => void
}) {
  const condition = field.when
  const source = earlier.find(f => f.id === condition?.field)
  return <div className={s.stack}>
    <div className={s.grid}>
      <label>Label<input value={field.label} onChange={e => edit({ label: e.target.value })} /></label>
      <label>Answer belongs to<select disabled={published} value={field.target}
        onChange={e => edit({ target: e.target.value as Field['target'] })}>
        <option value="lead">Lead</option><option value="contact">Customer</option>
      </select></label>
      <label>Field type<select disabled={published} value={field.type}
        onChange={e => edit({ type: e.target.value as Field['type'] })}>
        {Object.entries(types).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label className={s.check}><input type="checkbox" checked={!!field.required}
        onChange={e => edit({ required: e.target.checked })} />Required</label>
    </div>
    {published && <p>To change the type or where answers are stored, archive this field and add another.</p>}
    {field.id === 'rating' ? <p>Choices: {field.choices?.join(', ')}. They cannot change, because the leads list uses the same rating.</p>
      : ['select', 'multi'].includes(field.type) &&
        <Lines label="Choices, one per line" values={field.choices} change={choices => edit({ choices })} />}
    <div className={s.grid}>
      <label>Show this field<select value={condition?.field ?? ''}
        onChange={e => edit({ when: e.target.value ? { field: e.target.value, equals: '' } : undefined })}>
        <option value="">Always</option>
        {condition && !source && <option value={condition.field}>Choose an earlier field</option>}
        {earlier.map(f => <option key={f.id} value={f.id}>When {f.label}</option>)}
      </select></label>
      {condition && source && <label>{source.type === 'multi' ? 'Includes' : 'Equals'}
        <Comparison field={source} value={condition.equals} change={equals => edit({ when: { ...condition, equals } })} />
      </label>}
    </div>
    <details className={s.access}>
      <CrmSummary>Role access</CrmSummary>
      <p>Workspace permissions still apply. Editing also requires view access. Keep at least one role selected per list.</p>
      <div className={s.grid}>
        <RoleAccess label="View" roles={roles} selected={field.read ?? []} change={read => edit({ read })} />
        <RoleAccess label="Edit" roles={roles} selected={field.write ?? []} change={write => edit({ write })} />
      </div>
    </details>
  </div>
}

function Preview({ sections }: { sections: Field[][] }) {
  const [answers, setAnswers] = useState<Record<string, string[]>>({})
  const visible = new Set<string>()
  const allowed = (roles?: string[]) => !roles?.length || roles.includes('sales_agent')
  const groups = sections.map(section => section.filter(field => {
    const when = field.when
    if (field.archived || !allowed(field.read)) return false
    if (when && (!visible.has(when.field) || !answers[when.field]?.includes(when.equals))) return false
    visible.add(field.id)
    return true
  })).filter(section => section.length)
  return <>
    <p>Sales Agent preview. Try sample answers here. They will be discarded when you close the preview.</p>
    {!groups.length && <p>No fields are visible to sales agents.</p>}
    {groups.map(section => <fieldset key={section[0].id} className={s.block}>
      <legend>{section[0].section}</legend>
      <div className={s.grid}>{section.map(field => {
        const value = answers[field.id] ?? []
        const change = (next: string[]) => setAnswers({ ...answers, [field.id]: next })
        const disabled = !allowed(field.write)
        const title = field.label + (field.required ? ' (required)' : '') + (disabled ? ' (read only)' : '')
        if (field.type === 'multi') return <fieldset key={field.id} disabled={disabled}>
          <legend>{title}</legend>
          {clean(field.choices).map((choice, i) => <label key={i} className={s.check}>
            <input type="checkbox" checked={value.includes(choice)} onChange={() => change(toggle(value, choice))} />{choice}
          </label>)}
        </fieldset>
        if (field.type === 'checkbox') return <label className={s.check} key={field.id}>
          <input type="checkbox" disabled={disabled} checked={value[0] === 'true'}
            onChange={e => change([String(e.target.checked)])} />{title}
        </label>
        return <label key={field.id}>{title}
          {field.type === 'select' ? <select disabled={disabled} value={value[0] ?? ''} onChange={e => change([e.target.value])}>
            <option value="">Choose an option</option>
            {clean(field.choices).map((v, i) => <option key={i}>{v}</option>)}
          </select> : <input disabled={disabled} type={field.type} step="any"
            value={value[0] ?? ''} onChange={e => change([e.target.value])} />}
        </label>
      })}</div>
    </fieldset>)}
  </>
}

function Profile({ sections, roles, config, change }: Pick<Props, 'roles' | 'config'> & {
  sections: Field[][]; change: (groups: Field[][]) => void
}) {
  const [open, setOpen] = useState('')
  const [preview, setPreview] = useState(false)
  function add(index: number) {
    const section = sections[index]
    const next: Field = { id: crypto.randomUUID(), section: section?.[0].section ?? 'New section', label: '', type: 'text', target: 'lead' }
    change(section ? replace(sections, index, [...section, next]) : [...sections, [next]])
    setOpen(next.id)
  }
  const fields = sections.flat()
  return <>
    <div className={s.row}>
      <h3>{preview ? 'Agent preview' : 'Form sections'}</h3>
      <Button type="button" variant="outline" aria-pressed={preview} onClick={() => setPreview(!preview)}>
        <Eye aria-hidden />{preview ? 'Edit fields' : 'Preview as sales agent'}
      </Button>
    </div>
    {preview ? <Preview sections={sections} /> : <>
      <p>Customer answers follow the person across inquiries. Lead answers stay with one inquiry.</p>
      {sections.map((section, i) => {
        function update(group: Field[]) {
          change(group.length ? replace(sections, i, group) : sections.filter((_, index) => index !== i))
        }
        return <section key={section[0].id} className={s.group}>
          <div className={s.heading}>
            <input aria-label={`Section ${i + 1} name`} value={section[0].section}
              onChange={e => update(section.map(f => ({ ...f, section: e.target.value })))} />
            <Order items={sections} index={i} label={section[0].section} change={change} />
          </div>
          {section.map((field, j) => {
            const published = config.fields.some(f => f.id === field.id)
            const expanded = open === field.id
            const label = field.label || 'New field'
            const edit = (patch: Partial<Field>) => update(replace(section, j, { ...field, ...patch }))
            return <div key={field.id} className={s.item}>
              <div className={s.row}>
                <button type="button" className={s.expand} aria-expanded={expanded} onClick={() => setOpen(expanded ? '' : field.id)}>
                  <ChevronDown size={16} aria-hidden /><span>{label}
                    <small>{field.archived ? 'Archived' : [field.target === 'lead' ? 'Lead' : 'Customer', types[field.type],
                      field.required && 'Required', field.when && 'Conditional'].filter(Boolean).join(' · ')}</small>
                  </span>
                </button>
                <Order items={section} index={j} label={label} change={update} />
              </div>
              {expanded && <div className={s.stack}>
                {!field.archived && <FieldEditor field={field} roles={roles} published={published} edit={edit}
                  earlier={fields.slice(0, fields.indexOf(field)).filter(f => !f.archived && !f.when &&
                    (field.target === 'lead' || f.target === 'contact'))} />}
                <div className={s.row}>
                  {published && <p>Archived answers stay in the record history.</p>}
                  {published ? <Button type="button" variant="outline" onClick={() => edit({ archived: !field.archived })}>
                    {field.archived ? 'Restore field' : 'Archive field'}
                  </Button> : <Button type="button" variant="outline" onClick={() => update(section.filter(f => f.id !== field.id))}>Remove field</Button>}
                </div>
              </div>}
            </div>
          })}
          <div className={s.item}>
            <Button type="button" variant="ghost" onClick={() => add(i)}><Plus aria-hidden />Add field</Button>
          </div>
        </section>
      })}
      <div><Button type="button" variant="outline" onClick={() => add(sections.length)}><Plus aria-hidden />Add section</Button></div>
    </>}
  </>
}

function MethodOptions() {
  return <>
    {Object.entries(methods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    <option disabled>AI-assisted (unavailable)</option>
  </>
}

function PipelineEditor({ draft, update, config }: SettingsProps & Pick<Props, 'config'>) {
  const { pipelines, method, selection, conversion } = draft
  const [id, setId] = useState(pipelines[0].id)
  const pipeline = pipelines.find(p => p.id === id) ?? pipelines[0]
  const active = draft.fields.filter(f => !f.archived)
  const { stages, criteria = [] } = pipeline
  const standard = leadStages.filter(stage => !stages.some(st => st.id === stage.id && st.name === stage.name))
  const conversionPipeline = pipelines.find(p => p.id === draft.conversionPipeline) ?? pipelines[0]
  function edit(patch: Partial<Pipeline>) {
    update({ pipelines: replace(pipelines, pipelines.indexOf(pipeline), { ...pipeline, ...patch }) })
  }
  function addPipeline() {
    const next: Pipeline = { id: crypto.randomUUID(), name: 'New pipeline', goal: 'sale', stages: leadStages }
    update({ pipelines: [...pipelines, next] })
    setId(next.id)
  }
  return <>
    <h3>Workspace defaults</h3>
    <div className={s.grid}>
      <label>Pipeline selection<select value={selection} onChange={e => update({ selection: e.target.value as Config['selection'] })}>
        <option value="automatic">Automatic with manager override</option>
        <option value="manual">Manual</option><option value="default">Default pipeline first</option>
      </select></label>
      <label>Default pipeline<select value={pipelines[0].id} onChange={e => {
        const next = pipelines.find(p => p.id === e.target.value)!
        update({ pipelines: [next, ...pipelines.filter(p => p !== next)] })
      }}>{pipelines.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label>Qualification<select value={method} onChange={e => update({ method: e.target.value as Method })}>
        <MethodOptions />
      </select></label>
      <label>Convert to customer<select value={conversion} onChange={e => update({
        conversion: e.target.value as Config['conversion'],
        conversionPipeline: e.target.value === 'stage' ? pipelines[0].id : undefined,
        conversionStage: e.target.value === 'stage' ? 'qualified' : undefined,
      })}>
        <option value="won">First won sale</option><option value="manual">Manual</option>
        <option value="stage">On entering a stage</option>
      </select></label>
      {conversion === 'stage' && <>
        <label>Conversion pipeline<select value={conversionPipeline.id}
          onChange={e => update({ conversionPipeline: e.target.value, conversionStage: 'qualified' })}>
          {pipelines.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select></label>
        <label>Conversion stage<select value={draft.conversionStage} onChange={e => update({ conversionStage: e.target.value })}>
          {conversionPipeline.stages.map(stage => <option key={stage.id} value={stage.id}>{stage.name}</option>)}
        </select></label>
      </>}
    </div>
    <div className={s.heading}>
      <label>Editing pipeline<select value={pipeline.id} onChange={e => setId(e.target.value)}>
        {pipelines.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>
      <Button type="button" variant="outline" onClick={addPipeline}><Plus aria-hidden />Add pipeline</Button>
      {!config.pipelines.some(p => p.id === pipeline.id) && <Button type="button" variant="outline"
        disabled={draft.conversionPipeline === pipeline.id} onClick={() => {
          const remaining = pipelines.filter(p => p !== pipeline)
          update({ pipelines: remaining })
          setId(remaining[0].id)
        }}>Remove pipeline</Button>}
    </div>
    <div className={s.grid}>
      <label>Pipeline name<input value={pipeline.name} onChange={e => edit({ name: e.target.value })} /></label>
      <label>Goal<select value={pipeline.goal} onChange={e => edit({ goal: e.target.value as Pipeline['goal'] })}>
        <option value="sale">Won sale</option><option value="handoff">Accepted handoff</option>
        <option value="both">Handoff and sale</option>
      </select></label>
      <label>Qualification method<select value={pipeline.method ?? ''}
        onChange={e => edit({ method: (e.target.value || undefined) as Pipeline['method'] })}>
        <option value="">Use default ({methods[method]})</option><MethodOptions />
      </select></label>
    </div>
    {selection === 'automatic' && <Lines label="Match a source or interest, one exact match per line"
      values={pipeline.matches} change={matches => edit({ matches })} />}
    {(['criteria','ai'].includes(pipeline.method ?? method) || criteria.length > 0) && <>
      <h3>Qualification criteria</h3>
      {(pipeline.method ?? method)==='ai' && <p>AI suggests a review. An authorized person confirms it. Managers can review manually when AI is off.</p>}
      <p>{!['criteria','ai'].includes(pipeline.method ?? method) ? 'These rules are inactive for the current method.'
        : active.length ? 'All conditions must be met.' : 'Add a profile field before defining criteria.'}</p>
      {criteria.map((rule, index) => {
        const source = active.find(f => f.id === rule.field)
        const set = (patch: Partial<Criterion>) => edit({ criteria: replace(criteria, index, { ...rule, ...patch }) })
        return <div className={s.grid} key={index}>
          <label>Field<select value={rule.field} onChange={e => set({ field: e.target.value, op: 'eq', value: '' })}>
            <option value="">Choose a field</option>
            {active.map(f => <option key={f.id} value={f.id}>{f.section} / {f.label}</option>)}
          </select></label>
          {source && <>
            <label>Condition<select value={rule.op} onChange={e => set({ op: e.target.value as Criterion['op'] })}>
              <option value="eq">{source.type === 'multi' ? 'Includes' : 'Equals'}</option>
              {source.type === 'number' && <><option value="gte">At least</option><option value="lte">At most</option></>}
            </select></label>
            <label>Value<Comparison field={source} value={rule.value} change={value => set({ value })} /></label>
          </>}
          <Button type="button" variant="outline" onClick={() => edit({ criteria: criteria.filter(c => c !== rule) })}>Remove condition</Button>
        </div>
      })}
      <div><Button type="button" variant="outline" disabled={!active.length}
        onClick={() => edit({ criteria: [...criteria, { field: '', op: 'eq', value: '' }] })}>
        <Plus aria-hidden />Add condition
      </Button></div>
    </>}
    <h3>Stages</h3>
    <p>The entry stage stays first. Entering any Qualified stage qualifies the lead, an Unqualified stage closes it, and a lead reaches the closed deal stage by winning a deal.</p>
    <div className={s.group}>
      {stages.map((stage, i) => {
        const pinned = i === 0
        const fixed = ['new', 'qualified', 'won'].includes(stage.id)
        const required = stage.required ?? []
        const set = (patch: Partial<typeof stage>) => edit({ stages: replace(stages, i, { ...stage, ...patch }) })
        return <div key={stage.id} className={s.item}>
          <div className={s.row}>
            <input type="color" aria-label={`Color for ${stage.name}`} value={stage.color} onChange={e => set({ color: e.target.value })} />
            <input aria-label={`Stage ${i + 1} name`} value={stage.name} onChange={e => set({ name: e.target.value })} />
            {!pinned && <Order items={stages.slice(1)} index={i - 1} label={stage.name}
              change={items => edit({ stages: [stages[0], ...items] })} />}
            <select aria-label={`Phase for ${stage.name}`} disabled={fixed} value={phaseOf(stage)} onChange={e => set({ phase: e.target.value as Phase })}>
              {Object.entries(phases).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            {!['new', 'qualified'].includes(stage.id) && <Button type="button" variant="outline"
              disabled={draft.conversionPipeline === pipeline.id && draft.conversionStage === stage.id}
              onClick={() => edit({ stages: stages.filter(st => st !== stage) })}>Remove stage</Button>}
          </div>
          <details className={s.access}>
            <CrmSummary>Required fields ({required.length})</CrmSummary>
            {!active.length && !required.length && <p>Add profile fields to set requirements.</p>}
            <div className={s.grid}>{draft.fields.filter(f => !f.archived || required.includes(f.id)).map(f =>
              <label key={f.id} className={s.check}>
                <input type="checkbox" checked={required.includes(f.id)}
                  onChange={() => set({ required: toggle(required, f.id) })} />
                {f.section} / {f.label}{f.archived && ' (archived)'}
              </label>)}</div>
          </details>
        </div>
      })}
    </div>
    <div className={s.row}><Button type="button" variant="outline" onClick={() => edit({ stages: [
      ...stages, { id: crypto.randomUUID(), name: 'New stage', color: phaseColors.working, phase: 'working' },
    ] })}><Plus aria-hidden />Add stage</Button>
      {standard.length > 0 && <Button type="button" variant="outline" onClick={() => edit({ stages: [
        ...leadStages.map(stage => ({ ...stage, required: stages.find(st => st.id === stage.id)?.required })),
        ...stages.filter(stage => !leadStages.some(st => st.id === stage.id)),
      ] })}>Use the standard lead stages</Button>}</div>
  </>
}

function Activities({ draft, update }: SettingsProps) {
  return <>
    <h3>Contact deadlines</h3>
      <p>Both timers use the working hours and holidays in Lead assignment.</p>
    <div className={s.grid}>
      <label>First attempt (minutes)<input type="number" min="1" value={draft.attemptMinutes || ''}
        onChange={e => update({ attemptMinutes: Number(e.target.value) })} /></label>
      <label>Successful contact (minutes)<input type="number" min="1" value={draft.contactMinutes || ''}
        onChange={e => update({ contactMinutes: Number(e.target.value) })} /></label>
    </div>
    <h3>Leads at risk</h3>
    <p>A lead is also at high risk when nobody called within the first attempt limit, and at medium risk when nothing is planned.</p>
    <div className={s.grid}>
      {([['lateDays', 'High: follow-up late for more than (working days)'], ['highDays', 'High: no contact and nothing planned for (days)'],
        ['mediumDays', 'Medium: no contact for (days)']] as const).map(([key, label]) =>
        <label key={key}>{label}<input type="number" min="1" value={draft.risk[key] || ''}
          onChange={e => update({ risk: { ...draft.risk, [key]: Number(e.target.value) } })} /></label>)}
    </div>
    <h3>Call outcomes</h3>
    <p>Check the details agents must record. Unchecked details are optional.</p>
    {outcomes.map(outcome => {
      const selected = draft.outcomes[outcome] ?? []
      return <fieldset key={outcome} className={s.block}>
        <legend>{outcome}</legend>
        <div className={s.grid}>{(Object.keys(details) as (keyof typeof details)[]).map(key =>
          <label key={key} className={s.check}>
            <input type="checkbox" checked={selected.includes(key)} onChange={() =>
              update({ outcomes: { ...draft.outcomes, [outcome]: toggle(selected, key) } })} />
            {details[key]}
          </label>)}</div>
      </fieldset>
    })}
  </>
}

function FeedbackEditor({ draft, update }: SettingsProps) {
  const fields = draft.feedbackFields
  const change = (feedbackFields: FeedbackField[]) => update({ feedbackFields })
  return <section className={s.stack}>
    <h3>Meeting feedback</h3>
    <p>Online meetings and visits use this form. Submitted answers keep their original labels.</p>
    {!fields ? <>
      <Lines label="Required questions, one per line" values={draft.feedback} change={feedback => update({ feedback })} />
      <Button type="button" variant="outline" onClick={() => change(clean(draft.feedback).map(label =>
        ({ id: label, label, required: true })))}>Customize fields and choices</Button>
    </> : <>
      {fields.map((field, index) => {
        const edit = (patch: Partial<FeedbackField>) => change(replace(fields, index, { ...field, ...patch }))
        return <fieldset key={field.id} className={s.group}>
          <div className={s.heading}>
            <label>Question {index + 1}<input value={field.label} maxLength={200}
              onChange={e => edit({ label: e.target.value })} /></label>
            <Order items={fields} index={index} label={field.label || 'question'} change={change} />
            <Button type="button" variant="ghost" onClick={() => change(fields.filter(f => f !== field))}>Remove</Button>
          </div>
          <div className={s.item}>
            <div className={s.grid}>
              <label>Answer type<select value={field.choices ? 'choices' : 'text'}
                onChange={e => edit({ choices: e.target.value === 'choices' ? [] : undefined })}>
                <option value="text">Text</option><option value="choices">Dropdown</option>
              </select></label>
              <label className={s.check}><input type="checkbox" checked={field.required}
                onChange={e => edit({ required: e.target.checked })} />Required</label>
            </div>
            {field.choices && <Lines label="Choices, one per line" values={field.choices} change={choices => edit({ choices })} />}
          </div>
        </fieldset>
      })}
      <Button type="button" variant="outline" disabled={fields.length >= 100}
        onClick={() => change([...fields, { id: crypto.randomUUID(), label: '', required: false }])}>
        <Plus aria-hidden /> Add question
      </Button>
    </>}
  </section>
}

function check(draft: Config, sections: Field[][]) {
  if (draft.fields.length > 200) return 'Use up to 200 fields.'
  const names = sections.map(section => section[0].section.trim())
  if (names.includes('') || new Set(names).size !== names.length) return 'Give each profile section a unique name.'
  const active = new Map<string, Field>()
  for (const field of draft.fields) {
    if (!field.label.trim() || field.label.trim().length > 100) return `Enter a field label of 1–100 characters in ${field.section}.`
    if (field.archived) continue
    const choices = options(field)
    if (choices && (!choices.length || new Set(choices).size !== choices.length)) return `Enter distinct choices for ${field.label}.`
    if (field.when) {
      const source = active.get(field.when.field)
      if (!source || source.when || (source.target === 'lead' && field.target === 'contact')) {
        return `Choose an earlier, unconditional field for ${field.label} or show it always.`
      }
      if (!field.when.equals.trim() || options(source)?.includes(field.when.equals) === false) {
        return `Set a valid visibility value for ${field.label}.`
      }
    }
    active.set(field.id, field)
  }
  if (draft.pipelines.length > 40) return 'Use up to 40 pipelines.'
  for (const pipeline of draft.pipelines) {
    if (!pipeline.name.trim()) return 'Enter a pipeline name.'
    for (const stage of pipeline.stages) {
      if (!stage.name.trim()) return `Name every stage in ${pipeline.name}.`
      if (stage.required?.some(id => !active.has(id))) {
        return `Remove archived fields from ${stage.name} in ${pipeline.name} or restore them.`
      }
    }
    if ((pipeline.method ?? draft.method) === 'criteria' && !pipeline.criteria?.length) {
      return `Add a qualification condition for ${pipeline.name}.`
    }
    for (const rule of pipeline.criteria ?? []) {
      const source = active.get(rule.field)
      if (!source || !rule.value.trim() || options(source)?.includes(rule.value) === false ||
        (source.type !== 'number' && rule.op !== 'eq')) return `Check the qualification conditions for ${pipeline.name}.`
    }
  }
  if ([draft.attemptMinutes, draft.contactMinutes].some(v => !Number.isInteger(v) || v < 1 || v > 525600)) {
    return 'Set contact deadlines between 1 and 525,600 whole minutes.'
  }
  const { lateDays, highDays, mediumDays } = draft.risk
  if ([lateDays, highDays, mediumDays].some(v => !Number.isInteger(v) || v < 1) || lateDays > 30 || highDays > 365 || mediumDays > highDays) {
    return 'Set up to 30 working days for late follow-ups, up to 365 days without contact, and no more days for medium than for high risk.'
  }
  const questions = (draft.feedbackFields?.map(f => f.label.trim()) ?? clean(draft.feedback)).map(q => q.toLowerCase())
  if (questions.length > 100 || questions.some(q => !q || q.length > 200)) return 'Use up to 100 questions with labels of 1 to 200 characters.'
  if (new Set(questions).size !== questions.length) return 'Enter each feedback question once.'
  for (const field of draft.feedbackFields ?? []) {
    if (!field.choices) continue
    const choices = clean(field.choices)
    if (!choices.length || choices.length > 100 || new Set(choices).size !== choices.length)
      return `Enter 1 to 100 distinct choices for ${field.label}.`
  }
}

export function WorkflowSettings({wid,page,config,roles}:Pick<Props,'page'|'config'|'roles'> & {wid:string}) {
  const {notice,pending,save}=useJourney(wid)
  return <>
    {notice && <p className="mb-4 border-l-2 border-primary bg-muted p-3" role="status">{notice}</p>}
    <ConfigEditor key={config.revision} {...{config,roles,page,pending}} save={config=>save({kind:'configure',config})}/>
  </>
}

function ConfigEditor({ config, roles, save, pending, page }: Props) {
  const canFields = page === 'crmFields'
  const canSettings = page === 'crmPipelines'
  const [sections, setSections] = useState(() => {
    const grouped = new Map<string, Field[]>()
    for (const field of config.fields) {
      if (!grouped.has(field.section)) grouped.set(field.section, [])
      grouped.get(field.section)!.push(field)
    }
    return [...grouped.values()]
  })
  const [settings, setSettings] = useState(config)
  const [submitted, setSubmitted] = useState(false)
  const draft = { ...settings, fields: canFields ? sections.flat() : config.fields }
  const update = (patch: Partial<Config>) => setSettings({ ...settings, ...patch })
  const issue = check(draft, sections)
  function publish() {
    setSubmitted(true)
    if (issue || pending) return
    save({
      ...draft,
      fields: canFields ? draft.fields.map(field => ({
        ...field, section: field.section.trim(), label: field.label.trim(),
        choices: ['select', 'multi'].includes(field.type) ? clean(field.choices) : undefined,
      })) : config.fields,
      pipelines: canSettings ? draft.pipelines.map(p => ({ ...p, matches: p.matches && clean(p.matches) })) : config.pipelines,
      feedback: page === 'crmFeedback' ? (draft.feedbackFields?.filter(f => f.required).map(f => f.id) ?? clean(draft.feedback)) : config.feedback,
      feedbackFields: page === 'crmFeedback' ? draft.feedbackFields?.map(f => ({
        ...f, label: f.label.trim(), choices: f.choices && clean(f.choices),
      })) : config.feedbackFields,
    })
  }
  return <form className={s.editor} noValidate onSubmit={e => e.preventDefault()}>
    <fieldset disabled={pending} className={s.stack}>
      {canFields && <Profile sections={sections} roles={roles} config={config} change={setSections} />}
      {canSettings && <PipelineEditor draft={draft} update={update} config={config} />}
      {page === 'crmCalls' && <Activities draft={draft} update={update} />}
      {page === 'crmFeedback' && <FeedbackEditor draft={draft} update={update} />}
      <div className={s.footer}>
        {submitted && issue ? <strong role="alert">{issue}</strong> : <p>Publishing applies these changes to this workspace.</p>}
        <Button type="button" onClick={publish} disabled={pending}>{pending ? 'Publishing…' : 'Publish changes'}</Button>
      </div>
    </fieldset>
  </form>
}
