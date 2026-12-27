'use client'

import { DatePickerField } from '@/components/ui/date-picker'
import { CrmSummary } from './disclosure'
import Link from 'next/link'
import { useState, type FormEvent } from 'react'
import { Phone } from 'lucide-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet'
import { applicable, deadlines, displayTime, editable, missing, missingByStage, movable, type Answers, type Desk, type Field, type Lead, type Save } from './journey'
import type { Viewer } from './roles'
import { nextAction } from './agenda'
import { ratingLabels } from './filters'
import { dealValue, detailFields } from './lead-rows'
import { PhoneNumber } from './phone-number'
import { OpenWhatsApp, WhatsAppLog } from './whatsapp'
import { StagePicker } from './stage-picker'
import { byPhase, outcomeStages, phaseOf, phases } from './stages'
import { Meeting, MeetingFields } from './meeting'
import { DesignatedOwner } from './routing'
import type { RoutingData } from './routing-types'
import s from './sales.module.css'

type Props = { desk:Desk; viewer:Viewer; user:string; save:Save }
type Existing = Props & { lead:Lead }

// Row buttons open the record on the form for that action.
const presets:Record<string,{kind:string;outcome?:string}>={
  Call:{kind:'call',outcome:'Connected'},'No answer':{kind:'call',outcome:'No answer'},
  Meeting:{kind:'meeting'},'Follow-up':{kind:'followup'},Note:{kind:'note'},
}

function formValues(e:FormEvent<HTMLFormElement>) {
  e.preventDefault()
  const data = Object.fromEntries(new FormData(e.currentTarget)) as Record<string,string>
  if (data.phone) data.phone = data.phone.replace(/[\s()-]/g,'')
  else delete data.phone // An empty number keeps the saved one.
  return data
}

function activity(data:Record<string,string>,kind:string,id:string) {
  if (!data.stage) delete data.stage
  return {...data,kind,id}
}

export function Ownership({ desk, user, lead, configured }: Pick<Props,'desk'|'user'> & {lead?:Lead;configured?:boolean}) {
  const [owner,setOwner] = useState(configured ? '' : lead?.owner_id || user)
  const teams = desk.staff.find(m=>m.id===owner)?.teams ?? []
  return <div className={s.pair}>
    <label>Assignees<select name="owner" value={owner} required={!configured} onChange={e=>setOwner(e.target.value)}>
      {configured && <option value="">Use workspace routing</option>}
      {owner && !desk.staff.some(m=>m.id===owner) && <option value={owner}>Current owner</option>}
      {desk.staff.map(m=><option value={m.id} key={m.id}>{m.name}</option>)}
    </select></label>
    {owner && <label>Group<select key={owner} name="team" defaultValue={lead && teams.includes(lead.team) ? lead.team : teams[0]}>
      {(teams.length ? teams : ['General']).map(team=><option key={team}>{team}</option>)}
    </select></label>}
  </div>
}

function ContactInputs({lead}:{lead?:Lead}) {
  const hidden=lead?.contact?.hidden
  return <>
    <div className={s.pair}>
      <label>Full Name<input required name="name" autoComplete="off" defaultValue={lead?.contact?.name} maxLength={120} /></label>
      <label>Mobile Number<input required={!hidden} name="phone" type="tel" defaultValue={lead?.contact?.phone} maxLength={24} placeholder={hidden ?? '+20…'} inputMode="tel" aria-describedby="lead-phone-hint" /><small id="lead-phone-hint">{hidden ? 'Leave empty to keep the saved number.' : 'Include the country code.'}</small></label>
    </div>
    {lead && <label className={s.check}><input type="checkbox" name="optOut" defaultChecked={lead.contact?.optOut}/>Do not call or message</label>}
  </>
}

function readable(f:Field,viewer:Viewer) {
  return viewer.administrator || !f.read?.length || f.read.includes(viewer.code)
}
function writable(f:Field,viewer:Viewer) {
  return viewer.permissions.includes('fields_edit') && !f.readonly &&
    (viewer.administrator || !f.write?.length || f.write.includes(viewer.code))
}

// "shared" marks answers that also change this person's other inquiries.
function FieldInputs({fields,answers,change,viewer,shared}:{
  fields:Field[];answers:Answers;change:(answers:Answers)=>void;viewer:Viewer;shared?:boolean
}) {
  return [...new Set(fields.map(f=>f.section))].map(section=><fieldset key={section}>
    <legend>{section}</legend>
    <div className={s.pair}>
      {fields.filter(f=>f.section===section).map(f=>{
        const raw=answers[f.id]
        const update=(value:Answers[string])=>change({...answers,[f.id]:value})
        const disabled=!writable(f,viewer)
        const label=f.label+(f.required ? ' · Required to qualify' : '')+(shared && f.target==='contact' ? ' · Shared' : '')
        if (f.type==='checkbox') return <label key={f.id} className={s.check}>
          <input type="checkbox" checked={raw===true} disabled={disabled} onChange={e=>update(e.target.checked)} />{label}
        </label>
        if (f.type==='multi') return <fieldset key={f.id}><legend>{label}</legend>{f.choices?.map(option=>{
          const selected=Array.isArray(raw) ? raw : []
          return <label className={s.check} key={option}><input type="checkbox" disabled={disabled} checked={selected.includes(option)}
            onChange={e=>update(e.target.checked ? [...selected,option] : selected.filter(item=>item!==option))}/>{option}</label>
        })}</fieldset>
        return <label key={f.id}>{label}
          {f.type==='select' ? <select disabled={disabled} value={String(raw ?? '')} onChange={e=>update(e.target.value)}>
            <option value="">Select</option>{f.choices?.map(c=><option key={c}>{c}</option>)}
          </select> : <input type={f.type} step={f.type==='number' ? 'any' : undefined} disabled={disabled}
            value={String(raw ?? '')} onChange={e=>update(f.type==='number' && e.target.value ? Number(e.target.value) : e.target.value)} />}
        </label>
      })}
    </div>
  </fieldset>)
}

export function NewLead({ desk,viewer,user,save,done,initialPerson,configured }:Props & {
  done:(id?:string)=>void;initialPerson?:string;configured?:boolean
}) {
  const contacts = Array.from(new Map(desk.leads.filter(l=>l.person && l.contact).map(l=>[l.person,l])).values())
  const [person,setPerson] = useState(initialPerson ?? '')
  const [answers,setAnswers] = useState<Answers>({})
  // An existing contact keeps the details already on file.
  const fields=desk.config.fields.filter(f=>applicable(f,answers) && readable(f,viewer) && writable(f,viewer) && (!person || f.target==='lead'))
  return <>
    <SheetHeader><SheetTitle>New lead</SheetTitle><SheetDescription>Create an inquiry or link it to a confirmed contact.</SheetDescription></SheetHeader>
    <form className={s.form} onSubmit={e=>save({...formValues(e),kind:'create',
      values:Object.fromEntries(fields.flatMap(f=>answers[f.id]==null || answers[f.id]==='' ? [] : [[f.id,answers[f.id]]]))},done)}>
      {contacts.length>0 && <label>Contact<select name="person" value={person} onChange={e=>setPerson(e.target.value)}>
        <option value="">New contact</option>
        {contacts.map(l=><option key={l.person} value={l.person}>{l.contact?.name} · {l.contact?.phone ?? l.contact?.hidden}</option>)}
      </select></label>}
      <fieldset className="grid gap-3">
        <legend>Contact details</legend>
        {!person ? <ContactInputs/> : <p className="text-sm text-muted-foreground">This inquiry will use the selected contact’s existing details.</p>}
      </fieldset>
      <fieldset className="grid gap-3"><legend>Inquiry details</legend>
        <label>Interests<input name="interest" required maxLength={200} placeholder="What is the customer asking about?" /></label>
        <div className={s.pair}>
          <label>Original Source<input name="source" defaultValue="Manual" required maxLength={80}/></label>
          {viewer.permissions.includes('assign') && <label>Pipeline<select name="pipeline" required={desk.config.selection==='manual'}>
            <option value="">{desk.config.selection==='manual' ? 'Choose a pipeline' : desk.config.selection==='default' ? 'Workspace default' : 'Automatic'}</option>
            {desk.config.pipelines.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>}
        </div>
        <details><CrmSummary>Campaign and form</CrmSummary><div className={s.pair}>
          <label>Campaign<input name="campaign" /></label><label>Form<input name="form"/></label>
        </div></details>
      </fieldset>
      <FieldInputs fields={fields} answers={answers} change={setAnswers} viewer={viewer}/>
      {viewer.permissions.includes('assign') && <fieldset className="grid gap-3">
        <legend>Assignment</legend>
        <Ownership desk={desk} user={user} configured={configured}/>
      </fieldset>}
      <Button type="submit">Create lead</Button>
    </form>
  </>
}

function Profile({lead,desk,viewer,save}:Existing) {
  const [answers,setAnswers]=useState<Answers>(lead.fields ?? {})
  const canContact=!!lead.contact && viewer.permissions.includes('edit')
  const fields=desk.config.fields.filter(f=>applicable(f,answers) && readable(f,viewer))
  const canChange = viewer.permissions.includes('fields_edit')
  return <form className={s.form} onSubmit={e=>{
    const data=formValues(e)
    const values=Object.fromEntries(fields.filter(f=>JSON.stringify(answers[f.id])!==JSON.stringify(lead.fields?.[f.id]))
      .map(f=>[f.id,answers[f.id]]))
    if (!data.interest || data.interest===lead.interest) delete data.interest
    save({kind:'profile',id:lead.id,values,...(canContact ? {...data,optOut:!!data.optOut} : {})})
  }}>
    {canContact && <ContactInputs lead={lead}/>}
    {canContact && <label>Interests<input name="interest" defaultValue={lead.interest==='Interest pending'?'':lead.interest}
      maxLength={200} placeholder="Confirm with the customer"/></label>}
    {missingByStage({...lead,fields:answers},desk.config).map(({stage,fields:required})=>
      <p key={stage.id} className="border-l-2 border-primary bg-muted p-3 text-sm">
        <strong>Needed for {stage.name}</strong> {required.map(f=>fields.includes(f)? f.label : 'Ask a manager').join(', ')}
      </p>)}
    <FieldInputs fields={fields} answers={answers} change={setAnswers} viewer={viewer} shared/>
    {(canChange || canContact) && <Button type="submit">Save profile</Button>}
  </form>
}

function Activity({lead,desk,save,viewer,user,preset}:Existing & {preset?:{kind:string;outcome?:string}}) {
  const contact=!!(lead.contact?.phone || lead.contact?.hidden) && !lead.contact.optOut && (lead.owner_id===user || viewer.administrator)
  const [kind,setKind]=useState(preset && (contact || preset.kind!=='call') ? preset.kind : contact ? 'call' : 'note')
  const [outcome,setOutcome]=useState(preset?.outcome ?? 'No answer')
  const stages=desk.config.pipelines.find(p=>p.id===lead.pipeline)?.stages.filter(st=>st.id!=='won' && st.id!==lead.stage) ?? []
  const suggested=stages.some(st=>st.id===outcomeStages[outcome]) ? outcomeStages[outcome] : ''
  const [version,setVersion]=useState(0)
  const requirements=kind==='call' ? desk.config.outcomes[outcome] ?? [] : []
  const meeting=kind==='meeting'||(kind==='call' && outcome==='Meeting scheduled')
  const needsTime=kind==='followup'||requirements.includes('due')
  return <form className={s.form} key={version} onSubmit={e=>save(activity(formValues(e),kind,lead.id),()=>setVersion(n=>n+1))}>
    <div className={s.pair}>
      <label>Log activity<select value={kind} onChange={e=>setKind(e.target.value)}>
        {contact && <option value="call">Call</option>}
        <option value="note">Note</option><option value="followup">Follow-up</option>{lead.contact && <option value="meeting">Meeting</option>}
      </select></label>
      {kind==='call' && <label>Call outcome<select name="outcome" value={outcome} onChange={e=>setOutcome(e.target.value)}>
        {Object.keys(desk.config.outcomes).map(x=><option key={x}>{x}</option>)}
      </select></label>}
    </div>
    {kind==='call' && <div className={s.pair}>{(['reason','next'] as const).map(key=><label key={key}>{key==='reason' ? 'Reason' : 'Next action'}{requirements.includes(key) && ' *'}
      <input name={key} required={requirements.includes(key)} /></label>)}</div>}
    {meeting ? <MeetingFields desk={desk} lead={lead} user={user}/> : (needsTime || kind==='call') && <label>Follow-up time{needsTime && ' *'}
      <input type="datetime-local" name="due" required={needsTime}/><small>Workspace time · {desk.zone ?? 'Africa/Cairo'}</small></label>}
    <label>Note{(kind==='note'||requirements.includes('note')) && ' *'}<textarea name="note" required={kind==='note'||requirements.includes('note')} maxLength={3000}/></label>
    {kind==='call' && lead.review!=='pending' && <label>Stage after this call<select key={outcome} name="stage" defaultValue={suggested}>
      <option value="">Keep the current stage</option>
      {byPhase(stages).map(group=><optgroup key={group.phase} label={phases[group.phase]}>
        {group.stages.map(st=><option key={st.id} value={st.id}>{st.name}</option>)}</optgroup>)}
    </select></label>}
    <Button type="submit">Save activity</Button>
  </form>
}

function Tasks({lead,desk,save,viewer,user}:Existing) {
  const canEdit=editable(lead,user,viewer.permissions)
  return lead.tasks?.filter(t=>t.kind==='meeting'||t.state==='scheduled').map(t=>{
    if (t.kind==='meeting') return <Meeting key={t.id} task={t} desk={desk} lead={lead} save={save} canEdit={canEdit && !!lead.contact && !!lead.owner_id}/>
    const change=(state:string,extra:object={})=>save({kind:'task',id:lead.id,task:t.id,state,...extra})
    return <article key={t.id} className={s.task}>
      <strong>Follow-up · {displayTime(t.due,desk.zone)}</strong><p>{t.note}</p>
      {canEdit && <>
        <div className={s.actions}>
          <Button onClick={()=>change('done')}>Complete</Button>
          <Button variant="outline" onClick={()=>change('cancelled')}>Cancel</Button>
        </div>
        <details><CrmSummary>Reschedule</CrmSummary><form className={s.form} onSubmit={e=>change('scheduled',formValues(e))}>
          <label>New time · {desk.zone ?? 'Africa/Cairo'}<input type="datetime-local" name="due" required/></label>
          <Button type="submit">Reschedule</Button>
        </form></details>
      </>}
    </article>
  })
}

const lossReasons=['Opted our rival','Price is too high','Junk Lead','Not interested','No requirement','Need only in future',
  'Product not satisfying','No proper follow-up','Appointment missed']

function Progress(props:Existing & {wid:string}) {
  const {desk,lead,viewer,user,save}=props
  const pl=desk.config.pipelines.find(p=>p.id===lead.pipeline)
  if (!pl) return null
  const method=pl.method ?? desk.config.method
  const incomplete=missing(lead,desk.config)
  const assign=viewer.permissions.includes('assign')
  const edit=editable(lead,user,viewer.permissions)
  const action=(kind:string)=>save({kind,id:lead.id})
  const lost=pl.stages.filter(st=>phaseOf(st)==='unqualified')
  return <div className={s.form}>
    <h3>{pl.name} · {pl.stages.find(st=>st.id===lead.stage)?.name}</h3>
    {!lead.closed && !lead.qualified_at && <>
      <p>Qualification · {method==='ai' ? 'AI-assisted' : method==='review' ? 'Manager approval' : method==='criteria' ? 'Criteria' : 'Manual'}</p>
      {incomplete.length>0 && <p>Missing information · {incomplete.map(f=>f.label+(f.readonly ? ' (ask a manager)' : '')).join(', ')}</p>}
      {(method==='criteria'||method==='ai') && pl.criteria?.map((rule,i)=>{
        const field=desk.config.fields.find(f=>f.id===rule.field)
        if (!field) return <p key={i}>Ask a manager to review a restricted field.</p>
        const value=lead.fields?.[rule.field]
        const ok=value!=null && value!=='' && (rule.op==='eq' ? (Array.isArray(value) ? value.includes(rule.value) : String(value)===rule.value)
          : rule.op==='gte' ? Number(value)>=Number(rule.value) : Number(value)<=Number(rule.value))
        return <p key={i}>{ok ? 'Met' : 'Needed'} · {field.label} {rule.op==='eq' ? '=' : rule.op==='gte' ? '≥' : '≤'} {rule.value}</p>
      })}
      {lead.review==='pending' ? <><p>Awaiting manager review</p>
        {viewer.permissions.includes('approve') && lead.submitted_by!==user && <>
          <Button onClick={()=>action('approve')}>Approve qualification</Button>
          <form className={s.form} onSubmit={e=>save({...formValues(e),id:lead.id,kind:'return'})}>
            <label>Reason for return<input required name="reason"/></label><Button type="submit" variant="outline">Return to agent</Button>
          </form>
        </>}
      </> : edit && <>
        {method==='ai' ? <>
          {viewer.permissions.includes('ai') && <Link className="underline" href={'/w/'+props.wid+'/crm/assistant?lead='+lead.id}>Review qualification with AI</Link>}
          {viewer.permissions.includes('approve') ? <Button variant="outline" disabled={!!incomplete.length}
            onClick={()=>save({kind:'qualify',id:lead.id,manualReview:true})}>Confirm after manual review</Button>
            : <p>If the assistant is unavailable, ask a manager to review the criteria.</p>}
        </> : <Button onClick={()=>action('qualify')} disabled={!!incomplete.length}>{method==='review' ? 'Request review' : 'Qualify lead'}</Button>}
        {assign && <label>Pipeline<select value={pl.id} onChange={e=>save({kind:'pipeline',id:lead.id,pipeline:e.target.value})}>
          {desk.config.pipelines.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
        </select></label>}
      </>}
    </>}
    {!lead.closed && lead.qualified_at && assign && pl.goal!=='sale' && !lead.handoff_at &&
      <Button onClick={()=>action('accept')}>Accept handoff</Button>}
    {edit && !lead.closed && pl.goal!=='handoff' && <form className={s.form} onSubmit={e=>{
      const data=formValues(e)
      save({...data,id:lead.id,kind:(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') ?? 'deal'})
    }}>
      <div className={s.pair}>
        <label>Deal value<input type="number" min="0" step="0.01" required name="value" defaultValue={lead.deal?.value}/></label>
        <label>Currency<input required name="currency" pattern="[A-Z]{3}" defaultValue={lead.deal?.currency ?? 'EGP'}/></label>
      </div>
      <DatePickerField label="Expected close" name="expected" defaultValue={lead.deal?.expected}/>
      <div className={s.actions}><Button type="submit" variant="outline" value="deal">Save deal</Button>
        {(lead.qualified_at || (['manual','criteria'].includes(method) && !incomplete.length)) && <Button type="submit" value="won">Mark won</Button>}</div>
    </form>}
    {edit && !lead.closed && pl.goal!=='handoff' && lead.review!=='pending' && <details><CrmSummary>Close as lost</CrmSummary>
      <form className={s.form} onSubmit={e=>save({...formValues(e),kind:'lost',id:lead.id})}>
        {lost.length>0 && <label>Stage<select name="stage" defaultValue={lead.qualified_at && lost.some(st=>st.id==='qualified-lost') ? 'qualified-lost' : lost[0].id}>
          {lost.map(st=><option key={st.id} value={st.id}>{st.name}</option>)}</select></label>}
        <label>Loss reason<input name="reason" required list="loss-reasons"/></label>
        <datalist id="loss-reasons">{lossReasons.map(reason=><option key={reason} value={reason}/>)}</datalist>
        <Button type="submit">Mark lost</Button>
      </form></details>}
    {lead.closed && <p>Closed · {lead.closed} {lead.deal?.value} {lead.deal?.currency} {lead.deal?.reason}</p>}
    {lead.closed==='lost' && edit && <p>Choose an open stage to reopen this lead.</p>}
    {edit && desk.config.conversion==='manual' && !lead.customerSince && lead.contact && <Button onClick={()=>action('convert')}>Mark as customer</Button>}
    {assign && !lead.pending && <details><CrmSummary>Transfer ownership</CrmSummary>
      <form className={s.form} onSubmit={e=>save({...formValues(e),kind:'transfer',id:lead.id})}>
        <Ownership desk={desk} lead={lead} user={user}/>
        <label>Transfer reason<input required name="reason" maxLength={500}/></label>
        <Button type="submit">Transfer lead</Button>
      </form></details>}
  </div>
}

function TimelineDetail({name,value,kind,desk}:{name:string;value:unknown;kind:string;desk:Desk}) {
  if (name==='feedback' && value && typeof value==='object') return <>
    {Object.entries(value).map(([question,answer])=><p key={question}>{question} · {String(answer || 'No answer')}</p>)}
  </>
  if (name==='organizer') return <div>Organizer · {desk.staff.find(m=>m.id===value)?.name ?? 'Staff member'}</div>
  if (name==='followup' && kind==='meeting followup' && value!=='No further action') return null
  const time=['verifiedAt','due','ends','previousEnd','callback'].includes(name) ||
    (name==='previous' && kind==='meeting rescheduled')
  const labels:Record<string,string>={ends:'End',previousEnd:'Previous end',callback:'Callback',place:'Venue',
    attendees:'Invited',attended:'Attended',stage:'Stage',from:'Previous stage',mode:'Format',followup:'Follow-up',
    rating:'Rating',added:'Added',removed:'Removed',...(kind==='rating' && {previous:'Before'})}
  return <div>{labels[name] ?? name} · {time ? displayTime(String(value),desk.zone) :
    typeof value==='object' ? JSON.stringify(value) : kind==='rating' ? ratingLabels[String(value)] ?? String(value) : String(value)}</div>
}

export function RecordPanel(props:Existing & {initialTab?:string;pick:(lead:Lead,stage:string)=>void;add:()=>void;wid:string;routing?:RoutingData}) {
  const {lead,viewer,user,wid,routing}=props
  const canEdit=editable(lead,user,viewer.permissions)
  const awaitingOwner=lead.pending && !lead.owner_id
  const contact=lead.contact && !awaitingOwner && canEdit && !lead.closed && !lead.contact.optOut && (viewer.administrator || lead.owner_id===user)
  const owner=lead.owner_id===user ? 'You' : props.desk.staff.find(m=>m.id===lead.owner_id)?.name ?? (lead.owner_id ? 'Assigned' : 'Unassigned')
  const demo=lead.source.startsWith('Demo · ')
  const validPhone=lead.contact?.hidden?.startsWith('+') || /^\+[1-9]\d{5,14}$/.test(lead.contact?.phone ?? '')
  const whatsapp=contact && validPhone && lead.owner_id===user && viewer.permissions.includes('whatsapp')
  const preset=presets[props.initialTab ?? '']
  const stages=props.desk.config.pipelines.find(p=>p.id===lead.pipeline)?.stages ?? []
  const time=(value?:string|number|null)=>value && displayTime(value,props.desk.zone)
  const next=nextAction(lead,lead.closed || lead.contact?.optOut ? {attempt:null,contact:null} : deadlines(lead,props.desk.config),Date.parse(props.desk.listing.asOf),
    stages.find(stage=>stage.id===lead.stage)?.name)
  const facts=[['Mobile Number',(lead.contact?.phone || lead.contact?.hidden) && <PhoneNumber wid={wid} id={lead.id} contact={lead.contact}
    name={lead.contact.name} call={contact && !lead.contact.phone && !demo}/>],['Assignees',owner],['Assignees Groups',lead.team],['Next action',next.dueAt!=null && next.label+' · '+time(next.dueAt)],
    ['Created At',time(lead.received_at)],['Assigned',time(lead.assigned_at)],['Qualified',time(lead.qualified_at)],['Deal value',dealValue(lead)],
    ...detailFields(props.desk.config).map(field=>[field.label,lead.fields?.[field.id]]),['ID',lead.id.slice(0,8)]].filter(([,value])=>value)
  const [tab,setTab]=useState(preset ? 'Activity' : props.initialTab==='Deal' ? 'Progress' : props.initialTab ?? (lead.closed ? 'Progress' : whatsapp && lead.whatsapp_pending_at ? 'WhatsApp' : 'Activity'))
  return <>
    <SheetHeader>
      <SheetTitle>{lead.contact?.name ?? lead.interest}</SheetTitle>
      <SheetDescription>{lead.interest} · {lead.source}{lead.customerSince && ' · Customer since '+displayTime(lead.customerSince,props.desk.zone)}</SheetDescription>
    </SheetHeader>
    <div className={s.actions}>
      {!lead.legacy && movable(lead,user,viewer.permissions) && <StagePicker stages={stages} value={lead.stage} name={lead.contact?.name ?? lead.interest} pick={id=>props.pick(lead,id)}/>}
      {demo && <p>Training record · Outreach disabled</p>}
      {!demo && contact && lead.contact?.phone && <a className={buttonVariants({variant:'outline'})} href={'tel:'+lead.contact?.phone}><Phone/>Call</a>}
      {whatsapp && !demo && <OpenWhatsApp wid={wid} lead={lead} show={()=>setTab('WhatsApp')}/>}
      {lead.contact && !validPhone && !lead.contact.optOut && <p>{canEdit ?
        'Add an international number starting with + in Profile.' : 'Ask the owner to add an international number.'}</p>}
      {lead.contact?.optOut && <strong>Contact opted out</strong>}
      {lead.person && viewer.permissions.includes('create') && <Button variant="outline" onClick={props.add}>New inquiry</Button>}
    </div>
    <dl className={s.facts}>{facts.map(([label,value])=><div key={String(label)}><dt>{label}</dt><dd><bdi>{value}</bdi></dd></div>)}</dl>
    {lead.pending && <aside className="border-l-2 border-primary bg-muted p-3 text-sm">
      {awaitingOwner?'Waiting for a manager to assign this inquiry.':'Transfer requested. The current owner keeps the next appointment.'}
      {routing?.reviews.some(r=>r.lead===lead.id) && <Link href={'/w/'+wid+'/crm/approvals'} className="ms-2 underline underline-offset-4">Review assignment</Link>}
    </aside>}
    <div className={s.nav}>{['Activity',...(whatsapp?['WhatsApp']:[]),'Profile','Progress','Timeline'].map(t=>
      <button type="button" key={t} aria-pressed={tab===t} onClick={()=>setTab(t)}>{t}</button>)}</div>
    {lead.whatsapp_pending_at && tab!=='WhatsApp' && <strong>WhatsApp outcome missing · {displayTime(lead.whatsapp_pending_at,props.desk.zone)}</strong>}
    {tab==='WhatsApp' && whatsapp && <WhatsAppLog {...props}/>}
    {tab==='Activity' && <><Tasks {...props}/>{canEdit && !lead.closed && !awaitingOwner && <Activity {...props} preset={preset}/>}
      {!canEdit && <p>Read-only inquiry</p>}</>}
    {tab==='Profile' && <>
      <fieldset disabled={!canEdit}><Profile {...props}/></fieldset>
      {routing && lead.person && lead.contact && viewer.permissions.includes('assign') && viewer.permissions.includes('contacts') &&
        <DesignatedOwner wid={wid} lead={lead.id} current={routing.designated[lead.person]} staff={routing.staff.filter(m=>m.agent)}/>}
    </>}
    {tab==='Progress' && !awaitingOwner && (lead.legacy ? <p>Only the original lead summary is available.</p> : <Progress {...props}/>)}
    {tab==='Timeline' && <ol>{lead.timeline?.length ? lead.timeline.map((event,i)=>
      <li className={s.task} key={i}><strong>{event.kind} {event.related && ' · Related inquiry'}</strong>
        <p>{displayTime(event.at,props.desk.zone)} · {event.author===wid?'CRM':event.author} · {event.event?.verified ? 'Verified by WhatsApp' : event.event?.automated ? 'Automatic' : 'Agent reported'}</p>
        {Object.entries(event.event ?? {}).filter(([key])=>!['automated','verified','task'].includes(key)).map(([key,value])=>
          <TimelineDetail key={key} name={key} value={value} kind={event.kind} desk={props.desk}/>)}
        {Object.entries(event.fields ?? {}).map(([key,value])=><div key={key}>
          {props.desk.config.fields.find(f=>f.id===key)?.label ?? 'Field'} · {String(value ?? '')}</div>)}
      </li>) : <li>No visible activity.</li>}</ol>}
  </>
}
