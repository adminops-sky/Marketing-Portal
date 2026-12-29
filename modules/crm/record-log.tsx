'use client'

import { useContext, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { FormSelect } from '@/components/ui/filter-select'
import { FormTouched } from '@/components/ui/form-touched'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { RecordActions, RecordField, RecordForm } from '@/modules/workspace/record-sheet'
import { displayTime, movable, moveBlock, type Desk, type Lead, type Save } from './journey'
import { logCommand, quickTime, quickTimes, wallTime } from './log'
import { MeetingFields } from './meeting'
import type { Viewer } from './roles'
import { isOpen } from './deal-stages'
import { LossReason } from './record-deals'
import { byPhase, outcomeStages, phaseOf, phases } from './stages'
import { whatsappResults } from './whatsapp'
import s from './sales.module.css'
import r from './record.module.css'

const kindLabels={call:'Call',whatsapp:'WhatsApp',meeting:'Meeting',note:'Note'}
export type Kind=keyof typeof kindLabels
type Props={lead:Lead;desk:Desk;user:string;viewer:Viewer;kind:Kind;kinds:Kind[];setKind:(kind:Kind)=>void
  /** A call result chosen on the lead's row. */
  result?:string
  /** "Schedule a follow-up" was chosen there, so the note form needs a time. */
  plan?:boolean}

/** One form for what happened, the stage it leads to and the next follow-up. */
export function LogActivity({save,saved,...props}:Props & {save:Save;saved:()=>void}) {
  return <RecordForm label="Log activity" save={(data,done)=>save(logCommand(data,props.lead),()=>{ done();saved() })}><Fields {...props}/></RecordForm>
}

function Fields({lead,desk,user,viewer,kind,kinds,setKind,result:preset='',plan=false}:Props) {
  const {config}=desk
  const zone=desk.zone ?? 'Africa/Cairo'
  const now=Date.parse(desk.listing.asOf)
  const [results,setResults]=useState<Partial<Record<Kind,string>>>({call:preset})
  const [due,setDue]=useState('')
  const result=results[kind] ?? ''
  const strict=kind==='whatsapp' && desk.whatsapp?.mode==='required'
  const needs:string[]=kind==='call' ? config.outcomes[result] ?? [] : strict ? ['note'] : []
  const meeting=kind==='meeting' || (kind==='call' && result==='Meeting scheduled')
  const open=(lead.tasks ?? []).filter(task=>task.kind==='followup' && task.state==='scheduled')
  const stages=config.pipelines.find(p=>p.id===lead.pipeline)?.stages ?? []
  const others=movable(lead,user,viewer.permissions) ? stages.filter(stage=>stage.id!=='won' && stage.id!==lead.stage) : []
  const suggested=kind==='call' ? outcomeStages[result] : undefined
  // The choice belongs to this kind and result. Another result suggests its own stage again.
  const choice='stage '+kind+result
  const [chosen,setChosen]=useState<{choice:string;stage:string}>()
  const usual=others.some(stage=>stage.id===suggested && !moveBlock(lead,config,stage.id)) ? suggested! : ''
  const goal=others.find(stage=>stage.id===(chosen?.choice===choice ? chosen.stage : usual))
  const losing=!!goal && phaseOf(goal)==='unqualified'
  const deals=lead.deals?.filter(isOpen).length ?? 0
  return <>
    <input type="hidden" name="kind" value={kind}/>
    <ToggleGroup className="segmented" aria-label="Kind of activity" value={[kind]}
      onValueChange={([next=kind])=>setKind(next as Kind)}>{kinds.map(id=>
      <ToggleGroupItem key={id} value={id}>{kindLabels[id]}</ToggleGroupItem>)}</ToggleGroup>
    {kind==='whatsapp' && <WhatsAppNotes {...{lead,desk}}/>}
    <div className={s.pair}>
      {(kind==='call' || kind==='whatsapp') && <FormSelect key={'result '+kind} label="Result" name="outcome" required placeholder="Choose a result" defaultValue={result}
        onValueChange={value=>setResults(old=>({...old,[kind]:value}))}
        options={kind==='call' ? Object.keys(config.outcomes).map(value=>({value,label:value})) : whatsappResults}/>}
      {others.length>0 && <FormSelect key={choice} label="Stage" name="stage" defaultValue={usual} onValueChange={stage=>setChosen({choice,stage})}
        options={[{value:'',label:'Keep '+(stages.find(stage=>stage.id===lead.stage)?.name ?? 'the current stage')},
          ...byPhase(others).flatMap(group=>group.stages.map(stage=>{
            const blocked=!!moveBlock(lead,config,stage.id)
            return {value:stage.id,label:stage.name,disabled:blocked,detail:blocked ? 'Needs more details first' : phases[group.phase]}
          }))]}/>}
      {losing ? <LossReason required={needs.includes('reason')} hint={deals ? `This also closes ${deals===1 ? 'the open deal' : `the ${deals} open deals`} of this lead as lost.` : undefined}/>
        : needs.includes('reason') && <RecordField label="Reason" name="reason" required maxLength={500}/>}
      {needs.includes('next') && <RecordField label="Next step" name="next" required maxLength={500}/>}
      {strict && !due && <FormSelect label="Next step" name="next" required placeholder="Choose the next step, or a time below"
        options={['Await reply','Call','Review with manager'].map(value=>({value,label:value}))}/>}
    </div>
    {meeting && <MeetingFields {...{desk,lead,user}}/>}
    <RecordField multiline label="Note" name="note" required={needs.includes('note') || (kind==='note' && !due && !plan)} maxLength={3000}/>
    {!meeting && <NextFollowUp {...{due,setDue,zone,now}} required={plan || needs.includes('due')}/>}
    {open.length>0 && <label className={s.check}><Checkbox key={open.map(task=>task.id+task.due).join()} name="finish" defaultChecked={open.every(task=>Date.parse(task.due)<=now)}/>
      {open.length===1 ? `Complete the open follow-up of ${displayTime(open[0].due,zone)}` : `Complete the ${open.length} open follow-ups`}</label>}
    <RecordActions submit={kind==='call' ? 'Save call' : kind==='whatsapp' ? 'Save WhatsApp' : meeting ? 'Book meeting' : due || plan ? 'Plan follow-up' : 'Save note'}/>
  </>
}

/** Quick choices that fill the date field, so the exact time is always visible and can be changed. */
export function NextFollowUp({due,setDue,zone,now,required,label='Next follow-up'}:{
  due:string;setDue:(due:string)=>void;zone:string;now:number;required?:boolean;label?:string
}) {
  const touched=useContext(FormTouched)
  const [quick,setQuick]=useState('')
  return <fieldset className={r.next}>
    <legend>{label}{required && <span aria-hidden> *</span>}</legend>
    <ToggleGroup className={r.quick} aria-label="Quick times" value={due && quick ? [quick] : []} onValueChange={([name])=>{
      touched()
      setQuick(name ?? '')
      setDue(name ? quickTime(name as typeof quickTimes[number],Date.now(),zone) : '')
    }}>{quickTimes.map(name=><ToggleGroupItem key={name} value={name}>{name}</ToggleGroupItem>)}</ToggleGroup>
    <RecordField label="Date and time" type="datetime-local" name="due" value={due} min={wallTime(now,zone)} required={required}
      onChange={event=>{ setQuick('');setDue(event.target.value) }} hint={'Times in '+zone}/>
  </fieldset>
}

function WhatsAppNotes({lead,desk}:{lead:Lead;desk:Desk}) {
  const policy=desk.whatsapp
  const automatic=policy?.mode==='automatic'
  const router=useRouter()
  useEffect(()=>{
    if (!automatic) return
    const refresh=()=>router.refresh()
    window.addEventListener('focus',refresh)
    return ()=>window.removeEventListener('focus',refresh)
  },[automatic,router])
  if (!automatic) return null
  const latest=lead.timeline?.find(event=>event.kind==='whatsapp' && !event.related)
  return <aside className={r.hint}>
    <p>Approved business numbers are tracked for you. Log anything else here.
      {!policy.sent && ' Record sent messages yourself.'}{!policy.reply && ' Record replies yourself.'}</p>
    {latest && <small>Latest: {String(latest.event.outcome)}, {displayTime(latest.at,desk.zone)}, {latest.event.verified ? 'verified' : 'reported by the agent'}</small>}
  </aside>
}

/** WhatsApp was opened from the portal and nobody has said yet what happened. */
export function WhatsAppPending({lead,desk,save,answer}:{lead:Lead;desk:Desk;save:Save;answer:()=>void}) {
  return <aside className={r.hint}>
    <p><strong>WhatsApp was opened on {displayTime(lead.whatsapp_pending_at!,desk.zone)}.</strong> What happened? Opening it does not count as contact.</p>
    <div className={s.actions}><Button type="button" variant="outline" onClick={answer}>Log the result</Button>
      <Button type="button" variant="ghost" onClick={()=>save({kind:'whatsapp-dismiss',id:lead.id})}>Nothing was sent</Button></div>
  </aside>
}
