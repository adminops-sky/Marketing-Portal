'use client'

import { saved, useActionError } from './feedback'
import { CrmSummary } from './disclosure'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DatePickerField } from '@/components/ui/date-picker'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { intakeAction } from './intake-actions'
import { displayTime, type Config } from './journey'
import { NoAgents } from './no-agents'
import type { Routing as Policy, RoutingAction, RoutingData, RoutingReview, RoutingRule, RoutingStaff } from './routing-types'
import s from './config-editor.module.css'

type Props = { wid:string; data:RoutingData; config:Config }
type Staff = Pick<RoutingStaff,'id'|'name'>
const methods = {
  manual: ['Manual', 'A manager chooses the owner for incoming leads.'],
  round_robin: ['Round robin', 'Eligible agents on the selected team take turns.'],
  workload: ['Workload', 'The eligible agent with the fewest open leads goes first.'],
  campaign: ['Campaign', 'Match a campaign to a team. Agents on that team take turns.'],
  custom: ['Custom rules', 'Match source or profile details to an agent or a team. Team members take turns.'],
}
const returning = {
  won:'Last won sale', latest:'Most recent inquiry', designated:'Designated customer owner', normal:'Use normal assignment',
}
const weekdays = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday']
const attributes = {campaign:'Campaign', source:'Source', form:'Form', ad:'Ad', interest:'Interest'}

function options(labels:Record<string,string>) {
  return Object.entries(labels).map(([value,label])=>({value,label}))
}

function people(staff:Staff[], blank:string, current?:string) {
  return [
    {value:'', label:blank},
    ...(current && !staff.some(m=>m.id===current) ? [{value:current,label:'Unavailable — choose another',disabled:true}] : []),
    ...staff.map(m=>({value:m.id,label:m.name})),
  ]
}

export function useRoutingAction(wid:string) {
  const [pending,start] = useTransition()
  const [error,setError] = useActionError()
  function reset() { setError('') }
  function submit(action:RoutingAction, message:string, done?:()=>void) {
    if (pending) return
    reset()
    start(async ()=>{
      try {
        const result = await intakeAction(wid,action)
        if (result.error) setError(result.error)
        else { saved(message); done?.() }
      } catch {
        setError('Could not confirm the change. Refresh to check before trying again.')
      }
    })
  }
  const status = error ? <strong role="alert">{error}</strong> : <p role="status">{pending ? 'Saving…' : ''}</p>
  return {pending,submit,status,reset,setError}
}

function Rule({rule,config,staff,teams,edit,remove}:{
  rule:RoutingRule; config:Config; staff:RoutingStaff[]; teams:string[]
  edit:(patch:Partial<RoutingRule>)=>void; remove:()=>void
}) {
  const fields = config.fields.filter(f=>!f.archived)
  const field = fields.find(f=>'field:'+f.id===rule.field)
  const choices = field?.type==='checkbox' ? ['true','false'] : field?.choices
  const agents = staff.filter(m=>m.agent && m.teams.includes(rule.team))
  return <fieldset className={s.group}>
    <div className={s.heading}>
      <label>Rule name<Input required maxLength={100} value={rule.name} onChange={e=>edit({name:e.target.value})}/></label>
      <label className={s.check}><input type="checkbox" checked={rule.active} onChange={e=>edit({active:e.target.checked})}/>Active</label>
      <Button type="button" variant="ghost" onClick={remove}>Remove rule</Button>
    </div>
    <div className={s.item}>
      <div className={s.grid}>
        <FormSelect label="Match field" value={rule.field} placeholder="Choose an available field"
          options={[...options(attributes),...fields.map(f=>({value:'field:'+f.id,label:f.label,detail:f.section}))]}
          onValueChange={next=>edit({field:next,value:''})}/>
        {choices ? <FormSelect label="Match value" value={rule.value} placeholder="Choose a value" required
          options={choices.map(value=>({value,label:value}))} onValueChange={value=>edit({value})}/> :
          <label>Match value<Input required maxLength={256} type={field?.type ?? 'text'} step="any"
            value={rule.value} onChange={e=>edit({value:e.target.value})}/></label>}
        <FormSelect label="Destination team" value={rule.team} placeholder="Choose a team" required
          options={teams.map(value=>({value,label:value}))} onValueChange={team=>edit({team,owner:''})}/>
        <FormSelect label="Assign to" value={rule.owner ?? ''} options={people(agents,'Team default',rule.owner)}
          onValueChange={owner=>edit({owner})}/>
      </div>
      {rule.team && !agents.length && <p>No eligible agents on this team. Matching leads will need manager review.</p>}
    </div>
  </fieldset>
}

function Calendar({policy,update}:{policy:Policy;update:(patch:Partial<Policy>)=>void}) {
  const {days,holidays} = policy
  return <>
    <div className={s.grid}>
      <label>Time zone<Input required placeholder="Africa/Cairo" value={policy.zone} onChange={e=>update({zone:e.target.value})}/></label>
      <label>Opens<Input required type="time" value={policy.opens} onChange={e=>update({opens:e.target.value})}/></label>
      <label>Closes<Input required type="time" value={policy.closes} onChange={e=>update({closes:e.target.value})}/></label>
    </div>
    <fieldset>
      <legend>Working days</legend>
      <div className={s.row}>{weekdays.map((label,i)=>{
        const day = i+1
        return <label className={s.check} key={day}><input type="checkbox" checked={days.includes(day)}
          onChange={e=>update({days:e.target.checked ? [...days,day] : days.filter(d=>d!==day)})}/>{label}</label>
      })}</div>
    </fieldset>
    <div className={s.row}>
      <strong>Holidays ({holidays.length})</strong>
      <Button type="button" variant="outline" disabled={holidays.length>=366}
        onClick={()=>update({holidays:[...holidays,'']})}><Plus aria-hidden/>Add holiday</Button>
    </div>
    {!!holidays.length && <div className={s.grid}>{holidays.map((date,i)=>
      <div key={i} className={s.row}>
        <div className="min-w-0 flex-1"><DatePickerField label={'Holiday '+(i+1)} required value={date}
          onValueChange={value=>update({holidays:holidays.map((d,j)=>j===i ? value : d)})}/></div>
        <Button type="button" variant="ghost" size="icon" className="self-end" aria-label={'Remove holiday '+(date || i+1)}
          onClick={()=>update({holidays:holidays.filter((_,j)=>j!==i)})}><X aria-hidden/></Button>
      </div>
    )}</div>}
  </>
}

function Settings({wid,initial,config,staff,teams}:{wid:string;initial:Policy;config:Config;staff:RoutingStaff[];teams:string[]}) {
  const [draft,setPolicy] = useState<Policy|null>(null)
  const policy = draft ?? initial
  const {rules,primary,backup,method} = policy
  const {pending,submit,status,reset,setError} = useRoutingAction(wid)
  const managers = staff.filter(m=>m.manager)
  function update(patch:Partial<Policy>) {
    reset()
    setPolicy({...policy,...patch})
  }
  function addRule() {
    update({rules:[...rules,{active:true,name:'',field:method==='custom' ? 'interest' : 'campaign',value:'',team:''}]})
  }
  return <form className={s.editor} onSubmit={e=>{
    e.preventDefault()
    if (!policy.days.length || policy.opens>=policy.closes) return setError('Choose working days and a closing time after opening.')
    if (new Set(policy.holidays).size!==policy.holidays.length) return setError('Remove the repeated holiday date.')
    if (backup && (!primary || primary===backup)) return setError('Choose a different primary manager for this backup.')
    try { Intl.DateTimeFormat('en',{timeZone:policy.zone.trim()}) }
    catch { return setError('Enter a time zone such as Africa/Cairo.') }
    submit({kind:'routing',routing:{
      ...policy,zone:policy.zone.trim(),
      rules:rules.map(rule=>({...rule,name:rule.name.trim(),value:rule.value.trim()})),
    }},'Routing settings saved.',()=>setPolicy(null))
  }}>
    <fieldset className={s.stack} disabled={pending}>
      <h2>New inquiries</h2>
      <div className={s.grid}>
        <FormSelect label="Assignment method" value={method}
          options={Object.entries(methods).map(([value,[label,detail]])=>({value,label,detail}))}
          onValueChange={value=>update({method:value as Policy['method']})}/>
        <FormSelect label="Default team" value={policy.fallback} onValueChange={fallback=>update({fallback})}
          options={[{value:'',label:'Ask a manager'},...teams.map(value=>({value,label:value}))]}/>
        <FormSelect label="Returning customers" value={policy.returning} options={options(returning)}
          onValueChange={value=>update({returning:value as Policy['returning']})}/>
      </div>
      <p>{methods[method][1]} If no rule matches, the default team gets the lead. Without a team, a manager decides.</p>
      {policy.returning!=='normal' && <p>Confirmed customers go to the selected agent when eligible. Follow-ups keep their current owner.</p>}
      <div className={s.footer}>
        <h2>Assignment rules</h2>
        <Button type="button" variant="outline" onClick={addRule} disabled={rules.length>=100}><Plus aria-hidden/>Add rule</Button>
      </div>
      <p>Every active rule applies across all methods. Two or more matches always require approval.</p>
      {rules.map((rule,i)=><Rule key={i} {...{rule,config,staff,teams}}
        edit={patch=>update({rules:rules.map((r,j)=>i===j ? {...r,...patch} : r)})}
        remove={()=>update({rules:rules.filter((_,j)=>i!==j)})}/>)}
      <h2 className={s.block+' pt-4'}>When nobody calls</h2>
      <div className={s.grid}>
        <FormSelect label={'No contact attempt after '+config.attemptMinutes+' working minutes'} className="max-w-md" value={policy.missedAttempt ?? 'remind'}
          options={options({automatic:'Move it once, then the Team Leader decides',review:'The Team Leader decides at once',remind:'Keep the owner and remind'})}
          onValueChange={value=>update({missedAttempt:value as Policy['missedAttempt']})}/>
      </div>
      <p>The next person in the team gets the same time. A lead does not move within 15 minutes after its owner opened the phone number, or while a WhatsApp
        result is missing. <Link className="quiet-link" href={'/w/'+wid+'/crm/call-settings'}>Change the time limit</Link></p>
      <details className={s.disclosure}>
        <CrmSummary meta={<>{primary ? managers.find(m=>m.id===primary)?.name || 'Unavailable' : 'Any authorized manager'} · {policy.minutes} min</>}>Who decides</CrmSummary>
        <div className={s.stack}>
          <div className={s.grid}>
            <FormSelect label="Primary manager" value={primary} options={people(managers,'Any authorized manager',primary)}
              onValueChange={value=>update({primary:value})}/>
            <FormSelect label="Backup manager" value={backup} options={people(managers,'No backup',backup)}
              onValueChange={value=>update({backup:value})}/>
            <label>Escalate after (working minutes)<Input required type="number" min={1} max={1440} value={policy.minutes || ''}
              onChange={e=>update({minutes:Number(e.target.value)})}/></label>
          </div>
          <p>The backup manager hears about a request that waited this long. Only working hours count. If the primary manager cannot see a lead, every manager who sees it decides.</p>
        </div>
      </details>
      <details className={s.disclosure}>
        <CrmSummary meta={<>{policy.zone} · {policy.opens} – {policy.closes} · {policy.days.length} days</>}>Working hours and holidays</CrmSummary>
        <div className={s.stack}><Calendar {...{policy,update}}/></div>
      </details>
      <div className={s.footer}>
        {status}
        <Button type="submit" disabled={pending}>Save routing settings</Button>
      </div>
    </fieldset>
  </form>
}

export function Review({wid,data,config,review}:Props & {review:RoutingReview}) {
  const {staff} = data
  const {current,proposed,team,changed} = review
  const {submit,status,pending,setError} = useRoutingAction(wid)
  const [owner,setOwner] = useState('')
  const [destination,setDestination] = useState('')
  const [pipeline,setPipeline] = useState('')
  const agents = staff.filter(m=>(m.agent || m.manual) && m.id!==current)
  const selected = agents.find(m=>m.id===owner)
  const name = (id:string)=>staff.find(m=>m.id===id)?.name ?? 'Unavailable agent'
  const zone = data.routing?.zone ?? 'Africa/Cairo'
  const time = (value:string)=>displayTime(value,zone)
  return <form onSubmit={e=>{
    e.preventDefault()
    const reason = String(new FormData(e.currentTarget).get('reason') ?? '').trim()
    if (!reason) return setError('Enter a reason for the decision.')
    if ((e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='decline') {
      submit({kind:'resolve',id:review.id,decision:'decline',reason},'Current owner kept.')
      return
    }
    if (!selected || !selected.teams.includes(destination)) return setError('Choose an eligible owner and team.')
    if (review.pipeline && !pipeline) return setError('Select a pipeline before assigning the lead.')
    submit({kind:'resolve',id:review.id,decision:'approve',reason,owner,team:destination,
      ...(review.pipeline ? {pipeline} : {})},'Owner assigned.')
  }}>
    <fieldset className={s.stack} disabled={pending}>
      <div className={s.grid} style={{alignItems:'start'}}>
        <div>
          <Link className="font-semibold underline underline-offset-4" href={'/w/'+wid+'/crm/leads?lead='+review.lead}>Open lead</Link>
          <p>Requested {time(review.created)} ({zone})</p>
          {review.due && <p>Decide before {time(review.due)}</p>}
        </div>
        <div>
          <strong>{current ? 'Transfer request' : 'Unassigned'}</strong>
          {current && <p>Current owner: <bdi>{name(current)}</bdi></p>}
          {(proposed || team) && <p>Proposed: <bdi>{[proposed && name(proposed),team].filter(Boolean).join(' / ')}</bdi></p>}
        </div>
        {!!review.rules.length && <div><strong>Matching rules</strong>
          {review.rules.map((rule,i)=><p key={i}><bdi>{rule}</bdi></p>)}</div>}
        {!!Object.keys(changed).length && <div><strong>{current ? 'Changed details' : 'Matching details'}</strong>
          {Object.entries(changed).map(([id,value])=><p key={id}>{config.fields.find(f=>f.id===id)?.label ?? 'Field'}:
            {' '}<bdi>{Array.isArray(value) ? value.join(', ') : String(value ?? 'Cleared')}</bdi></p>)}</div>}
        {!!review.commitments.length && <div><strong>Open commitments</strong>
          {review.commitments.map((task,i)=><p key={i}>{task.kind==='meeting' ? 'Meeting' : 'Follow-up'}, {time(task.due)}</p>)}</div>}
      </div>
      <NoAgents wid={wid} staff={staff}/>
      {current && <p>The current owner remains responsible until approval. Open commitments transfer with their original due times.</p>}
      <div className={s.grid}>
        <FormSelect label="New owner" value={owner} placeholder={agents.length ? 'Choose an agent' : 'No eligible agents'}
          disabled={!agents.length} options={agents.map(m=>({
            value:m.id,label:m.name,detail:[m.workload+' open leads',...m.teams].join(' · '),
          }))} onValueChange={id=>{
            setOwner(id)
            const teams = agents.find(m=>m.id===id)?.teams ?? []
            setDestination(teams.includes(team) ? team : teams.length===1 ? teams[0] : '')
          }}/>
        <FormSelect label="Team" disabled={!selected} value={destination} placeholder="Choose a team"
          options={(selected?.teams ?? []).map(value=>({value,label:value}))} onValueChange={setDestination}/>
        {review.pipeline && <FormSelect label="Pipeline" value={pipeline} placeholder="Choose a pipeline"
          options={config.pipelines.map(p=>({value:p.id,label:p.name}))} onValueChange={setPipeline}/>}
        <label>Decision reason<Input required name="reason" maxLength={500}/></label>
      </div>
      <div className={s.row}>
        {status}
        <div className={s.row}>
          <Button type="submit" value="approve" disabled={pending || !agents.length}>{current ? 'Approve transfer' : 'Confirm assignment'}</Button>
          {current && <Button type="submit" variant="outline" value="decline">Keep current owner</Button>}
        </div>
      </div>
    </fieldset>
  </form>
}

export function Routing({wid,data,config}:Props) {
  if (!data.routing) return <p>Routing settings are unavailable for this role.</p>
  return <>
    {!data.configured && <p className="panel mb-4 p-3 text-sm">These settings are not saved yet. Until you save them, a lead that nobody calls stays with its owner.</p>}
    <Settings key={wid} wid={wid} initial={data.routing} config={config} staff={data.staff} teams={data.teams}/>
  </>
}

export function DesignatedOwner({wid,lead,current='',staff}:{wid:string;lead:string;current?:string;staff:Staff[]}) {
  const [owner,setOwner] = useState(current)
  const {status,pending,submit,reset} = useRoutingAction(wid)
  return <form className={s.editor} onSubmit={e=>{
    e.preventDefault()
    submit({kind:'designate',id:lead,owner},'Customer owner saved.')
  }}>
    <fieldset disabled={pending} className={s.stack}>
      <FormSelect label="Designated customer owner" options={people(staff,'No designated owner',current)} value={owner}
        onValueChange={id=>{reset();setOwner(id)}}/>
      <p>Applies to future inquiries when routing uses the designated owner. Existing leads keep their owners.</p>
      <div className={s.footer}>
        {status}
        <Button type="submit" variant="outline" disabled={pending || current===owner}>Save customer owner</Button>
      </div>
    </fieldset>
  </form>
}
