'use client'

import { saved, useActionError } from './feedback'
import { CrmSummary } from './disclosure'
import Link from 'next/link'
import { useId, useState, useTransition } from 'react'
import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DatePickerField } from '@/components/ui/date-picker'
import { FormSelect } from '@/components/ui/filter-select'
import { intakeAction } from './intake-actions'
import type { Config } from './journey'
import type { Routing as Policy, RoutingAction, RoutingData, RoutingReview, RoutingRule, RoutingStaff } from './routing-types'
import s from './config-editor.module.css'

type Props = { wid:string; page:'crmRouting'|'crmApprovals'; data:RoutingData; config:Config }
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

function useRoutingAction(wid:string) {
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
  rule:RoutingRule; config:Config; staff:RoutingStaff[]; teams:string
  edit:(patch:Partial<RoutingRule>)=>void; remove:()=>void
}) {
  const fields = config.fields.filter(f=>!f.archived)
  const field = fields.find(f=>'field:'+f.id===rule.field)
  const choices = field?.type==='checkbox' ? ['true','false'] : field?.choices
  const agents = staff.filter(m=>m.agent && m.teams.includes(rule.team))
  return <fieldset className={s.group}>
    <div className={s.heading}>
      <label>Rule name<input required maxLength={100} value={rule.name} onChange={e=>edit({name:e.target.value})}/></label>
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
          <label>Match value<input required maxLength={256} type={field?.type ?? 'text'} step="any"
            value={rule.value} onChange={e=>edit({value:e.target.value})}/></label>}
        <label>Destination team<input list={teams} required maxLength={50} value={rule.team}
          onChange={e=>edit({team:e.target.value,owner:''})}/></label>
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
      <label>Time zone<input required placeholder="Africa/Cairo" value={policy.zone} onChange={e=>update({zone:e.target.value})}/></label>
      <label>Opens<input required type="time" value={policy.opens} onChange={e=>update({opens:e.target.value})}/></label>
      <label>Closes<input required type="time" value={policy.closes} onChange={e=>update({closes:e.target.value})}/></label>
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

function Settings({wid,initial,config,staff}:{wid:string;initial:Policy;config:Config;staff:RoutingStaff[]}) {
  const [draft,setPolicy] = useState<Policy|null>(null)
  const policy = draft ?? initial
  const {rules,primary,backup,method} = policy
  const {pending,submit,status,reset,setError} = useRoutingAction(wid)
  const teams = useId()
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
      ...policy,zone:policy.zone.trim(),fallback:policy.fallback.trim(),
      rules:rules.map(rule=>({...rule,name:rule.name.trim(),team:rule.team.trim(),value:rule.value.trim()})),
    }},'Routing settings saved.',()=>setPolicy(null))
  }}>
    <datalist id={teams}>{[...new Set(staff.flatMap(m=>m.teams))].map(team=><option key={team} value={team}/>)}</datalist>
    <fieldset className={s.stack} disabled={pending}>
      <h2>New inquiries</h2>
      <div className={s.grid}>
        <FormSelect label="Assignment method" value={method}
          options={Object.entries(methods).map(([value,[label,detail]])=>({value,label,detail}))}
          onValueChange={value=>update({method:value as Policy['method']})}/>
        <label>Fallback team<input list={teams} value={policy.fallback} maxLength={50} placeholder="Manager review"
          onChange={e=>update({fallback:e.target.value})}/></label>
        <FormSelect label="Returning customers" value={policy.returning} options={options(returning)}
          onValueChange={value=>update({returning:value as Policy['returning']})}/>
      </div>
      <p>{methods[method][1]} If no rule matches, the fallback team receives the lead. A manager reviews leads without an eligible team.</p>
      {policy.returning!=='normal' && <p>Confirmed customers go to the selected agent when eligible. Follow-ups keep their current owner.</p>}
      <div className={s.footer}>
        <h2>Assignment rules</h2>
        <Button type="button" variant="outline" onClick={addRule} disabled={rules.length>=100}><Plus aria-hidden/>Add rule</Button>
      </div>
      <p>Every active rule applies across all methods. Two or more matches always require approval.</p>
      {rules.map((rule,i)=><Rule key={i} {...{rule,config,staff,teams}}
        edit={patch=>update({rules:rules.map((r,j)=>i===j ? {...r,...patch} : r)})}
        remove={()=>update({rules:rules.filter((_,j)=>i!==j)})}/>)}
      <details className={s.disclosure}>
        <CrmSummary meta={<>{primary ? managers.find(m=>m.id===primary)?.name || 'Unavailable' : 'Any authorized manager'} · {policy.minutes} min</>}>Manager alerts</CrmSummary>
        <div className={s.stack}>
          <div className={s.grid}>
            <FormSelect label="Primary manager" value={primary} options={people(managers,'Any authorized manager',primary)}
              onValueChange={value=>update({primary:value})}/>
            <FormSelect label="Backup manager" value={backup} options={people(managers,'No backup',backup)}
              onValueChange={value=>update({backup:value})}/>
            <label>Escalate after (working minutes)<input required type="number" min={1} max={1440} value={policy.minutes || ''}
              onChange={e=>update({minutes:Number(e.target.value)})}/></label>
          </div>
          <p>Only working hours count toward the backup alert. The lead still needs a manager’s decision.</p>
          <FormSelect label="When the first attempt is overdue" value={policy.missedAttempt ?? 'remind'}
            options={options({remind:'Keep the owner and remind',review:'Request manager approval',automatic:'Transfer once to an available teammate'})}
            onValueChange={value=>update({missedAttempt:value as Policy['missedAttempt']})}/>
          <p>Deadlines follow working hours. Automatic transfers use the teammate with the fewest open leads. Missing WhatsApp outcomes and unavailable teammates require manager review.</p>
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

function Review({wid,data,config,review}:Omit<Props,'page'> & {review:RoutingReview}) {
  const {staff,now} = data
  const {current,proposed,team,changed} = review
  const {submit,status,pending,setError} = useRoutingAction(wid)
  const [owner,setOwner] = useState('')
  const [destination,setDestination] = useState('')
  const [pipeline,setPipeline] = useState('')
  const agents = staff.filter(m=>(m.agent || m.manual) && m.id!==current)
  const selected = agents.find(m=>m.id===owner)
  const name = (id:string)=>staff.find(m=>m.id===id)?.name ?? 'Unavailable agent'
  const waiting = Math.max(0,Math.floor((Date.parse(now)-Date.parse(review.created))/60000))
  const zone = data.routing?.zone ?? 'Africa/Cairo'
  const time = (value:string)=>new Date(value).toLocaleString('en-GB',{
    timeZone:zone,month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',
  })
  return <form className={s.item} onSubmit={e=>{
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
    <fieldset id={review.id} className={s.stack} disabled={pending}>
      <div className={s.row}>
        <h3><Link className="underline underline-offset-4" href={'/w/'+wid+'/crm/leads?lead='+review.lead}>
          <bdi>{review.interest || 'New inquiry'}</bdi>
        </Link></h3>
        <span className="tabular-nums">{waiting} min waiting</span>
      </div>
      <div className={s.grid}>
        <div>
          <strong>{review.reason}</strong>
          <p>Requested {time(review.created)} ({zone})</p>
          {review.due && <p>Escalation deadline {time(review.due)}</p>}
        </div>
        <div>
          <strong>{current ? 'Transfer request' : 'Unassigned'}</strong>
          {current && <p>Current owner · <bdi>{name(current)}</bdi></p>}
          {(proposed || team) && <p>Proposed · <bdi>{[proposed && name(proposed),team].filter(Boolean).join(' / ')}</bdi></p>}
        </div>
        {!!review.rules.length && <div><strong>Matching rules</strong>
          {review.rules.map((rule,i)=><p key={i}><bdi>{rule}</bdi></p>)}</div>}
        {!!Object.keys(changed).length && <div><strong>{current ? 'Changed details' : 'Matching details'}</strong>
          {Object.entries(changed).map(([id,value])=><p key={id}>{config.fields.find(f=>f.id===id)?.label ?? 'Field'} ·
            {' '}<bdi>{Array.isArray(value) ? value.join(', ') : String(value ?? 'Cleared')}</bdi></p>)}</div>}
        {!!review.commitments.length && <div><strong>Open commitments</strong>
          {review.commitments.map((task,i)=><p key={i}>{task.kind==='meeting' ? 'Meeting' : 'Follow-up'} · {time(task.due)}</p>)}</div>}
      </div>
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
        <label>Decision reason<input required name="reason" maxLength={500}/></label>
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

export function Routing({wid,page,data,config,group}:Props & {group?:string}) {
  if (page==='crmRouting') return data.routing ?
    <Settings key={wid} wid={wid} initial={data.routing} config={config} staff={data.staff}/> :
    <p>Routing settings are unavailable for this role.</p>
  return <section className={s.editor}>
    {group && <p>Group · <bdi>{group}</bdi> <Link className="quiet-link" href={'/w/'+wid+'/crm/approvals'}>All groups</Link></p>}
    <h2>Waiting for a decision ({data.reviews.length})</h2>
    {data.reviews.length ? data.reviews.map(review=>
      <Review key={review.id} {...{wid,data,config,review}}/>) :
      <p>No pending assignments or transfers.</p>}
  </section>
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
