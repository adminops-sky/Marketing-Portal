'use client'

import { useState, type ReactNode } from 'react'
import { Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { FormSelect } from '@/components/ui/filter-select'
import { RecordActions, RecordField, RecordForm, RecordLink } from '@/modules/workspace/record-sheet'
import { CrmSummary } from './disclosure'
import { FoundPage, isFoundPage } from './found-page'
import { applicable, displayTime, missingByStage, written, type Answers, type Desk, type Field, type Lead, type Save } from './journey'
import { dealValue } from './lead-rows'
import type { Viewer } from './roles'
import s from './sales.module.css'
import r from './record.module.css'

type Props={lead:Lead;desk:Desk;viewer:Viewer;user:string;save:Save}

/** Someone who may assign leads chooses the owner first, and then one of that person's teams. Without a `start` the person has to choose. */
export function Ownership({desk,start,team='',configured}:{desk:Pick<Desk,'staff'>;start:string;team?:string;configured?:boolean}) {
  const [chosen,setOwner]=useState('')
  // `configured` can change with the client of a new lead. An owner that this person chose stays.
  const owner=chosen || (configured ? '' : start)
  const teams=desk.staff.find(member=>member.id===owner)?.teams ?? []
  return <div className={s.pair}>
    <FormSelect label="Owner" name="owner" required={!configured} placeholder="Choose an agent" value={owner} onValueChange={setOwner} options={[...(configured ? [{value:'',label:'Use workspace routing'}] : []),
      ...(owner && !desk.staff.some(member=>member.id===owner) ? [{value:owner,label:'Current owner'}] : []),
      ...desk.staff.map(member=>({value:member.id,label:member.name}))]}/>
    {owner && <FormSelect key={owner} label="Team" name="team" defaultValue={teams.includes(team) ? team : teams[0] ?? 'General'}
      options={(teams.length ? teams : ['General']).map(value=>({value,label:value}))}/>}
  </div>
}

/** Which client a lead is for. An ended client is only a choice for the lead that has it. */
export function ClientField({desk,lead,pick}:{desk:Desk;lead?:Lead;pick?:(client:string)=>void}) {
  const current=lead?.client?.id ?? ''
  const clients=(desk.clients ?? []).filter(client=>!client.ended || client.id===current)
  // Someone who cannot open the client of this lead cannot change it either.
  if (!clients.length || (current && !clients.some(client=>client.id===current))) return null
  return <FormSelect label="Client" name="client" defaultValue={current} onValueChange={pick}
    options={[{value:'',label:'No client'},...clients.map(({id,name})=>({value:id,label:name}))]}/>
}

const foundPage=(lead?:Lead)=>lead?.sources?.find(isFoundPage)?.page

export function ContactInputs({lead}:{lead?:Lead}) {
  const hidden=lead?.contact?.hidden, country='Numbers outside Egypt need the country code.', page=foundPage(lead)
  return <>
    <div className={s.pair}>
      <RecordField label="Full name" name="name" required autoComplete="off" defaultValue={lead?.contact?.name} maxLength={120}/>
      <RecordField label="Mobile number" name="phone" type="tel" inputMode="tel" required={!!lead?.contact?.phone} defaultValue={lead?.contact?.phone} maxLength={24}
        placeholder={hidden ?? '+20…'} hint={hidden ? 'Leave empty to keep the saved number.' : lead?.contact?.phone ? country : <>Optional. {country} {page && <FoundPage page={page}/>}</>}/>
    </div>
    {lead && <label className={s.check}><Checkbox key={String(lead.contact?.optOut)} name="optOut" defaultChecked={lead.contact?.optOut}/>Do not call or message</label>}
  </>
}

/** Numbers are stored without spaces. An empty number keeps the saved one. */
export function contactValues({phone,...data}:Record<string,string>) {
  return phone ? {...data,phone:phone.replace(/[\s()-]/g,'')} : data
}

const readable=(field:Field,viewer:Viewer)=>viewer.administrator || !field.read?.length || field.read.includes(viewer.code)
const writable=(field:Field,viewer:Viewer)=>viewer.permissions.includes('fields_edit') && !field.readonly &&
  (viewer.administrator || !field.write?.length || field.write.includes(viewer.code))
const openFields=(desk:Desk,viewer:Viewer,answers:Answers)=>desk.config.fields.filter(field=>applicable(field,answers) && readable(field,viewer))
export const fillable=(desk:Desk,viewer:Viewer,answers:Answers)=>openFields(desk,viewer,answers).filter(field=>writable(field,viewer))

/** `shared` marks answers that also change this person's other inquiries. */
export function FieldInputs({fields,answers,change,viewer,shared}:{
  fields:Field[];answers:Answers;change:(field:string,value:Answers[string])=>void;viewer:Viewer;shared?:boolean
}) {
  return [...new Set(fields.map(field=>field.section))].map(section=><fieldset key={section} className={r.group}>
    <legend>{section}</legend>
    <div className={s.pair}>{fields.filter(field=>field.section===section).map(field=>{
      const value=answers[field.id]
      const update=(next:Answers[string])=>change(field.id,next)
      const disabled=!writable(field,viewer)
      const label=field.label+(field.required ? ' (required to qualify)' : '')+(shared && field.target==='contact' ? ' (shared)' : '')
      if (field.type==='checkbox') return <label key={field.id} className={s.check}><Checkbox checked={value===true} disabled={disabled} onCheckedChange={update}/>{label}</label>
      if (field.type==='multi') return <fieldset key={field.id} className={r.group}><legend>{label}</legend>{field.choices?.map(option=>{
        const selected=Array.isArray(value) ? value : []
        return <label className={s.check} key={option}><Checkbox disabled={disabled} checked={selected.includes(option)}
          onCheckedChange={on=>update(on ? [...selected,option] : selected.filter(item=>item!==option))}/>{option}</label>
      })}</fieldset>
      if (field.type==='select') return <FormSelect key={field.id} label={label} disabled={disabled} value={String(value ?? '')} onValueChange={update}
        options={[{value:'',label:'Not set'},...(field.choices ?? []).map(choice=>({value:choice,label:choice}))]}/>
      return <RecordField key={field.id} label={label} type={field.type} step={field.type==='number' ? 'any' : undefined} disabled={disabled} value={String(value ?? '')}
        onChange={event=>update(field.type==='number' && event.target.value ? Number(event.target.value) : event.target.value)}/>
    })}</div>
  </fieldset>)
}


function Facts({title,rows}:{title:string;rows:[string,ReactNode][]}) {
  return <section className={r.section}><h3>{title}</h3>
    <dl className={r.facts}>{rows.map(([label,value])=><div key={label}><dt>{label}</dt><dd><bdi>{value || <span className={r.quietText}>Not set</span>}</bdi></dd></div>)}</dl></section>
}

export function Details({lead,desk,viewer,user,wid,save,edit,setEdit,canEdit,action,children}:Props & {
  wid:string;edit:boolean;setEdit:(edit:boolean)=>void;canEdit:boolean
  action?:ReactNode
  /** Settings of this customer that have their own form. */
  children?:ReactNode
}) {
  const time=(value?:string|null)=>value && displayTime(value,desk.zone)
  const fields=openFields(desk,viewer,lead.fields ?? {})
  const contact=canEdit && !!lead.contact
  const needed=missingByStage(lead,desk.config)
  const {client}=lead, page=foundPage(lead)
  if (edit && (contact || canEdit)) return <RecordForm label="Edit details" save={({optOut,interest,client:picked,...data},done)=>{
    const values=JSON.parse(data.values ?? '{}')
    delete data.values
    save({kind:'profile',id:lead.id,values,...(picked!==undefined && picked!==(client?.id ?? '') && {client:picked}),...(contact && {...contactValues(data),optOut:!!optOut,...(interest && interest!==lead.interest && {interest})})},()=>{ done();setEdit(false) })
  }}><Editor {...{lead,desk,viewer,contact}}/><RecordActions submit="Save details" cancel={()=>setEdit(false)}/></RecordForm>
  return <>
    {needed.map(({stage,fields:required})=><p key={stage.id} className={r.hint}><strong>Needed for {stage.name}:</strong> {required.map(field=>fields.includes(field) ? field.label : 'ask a manager').join(', ')}</p>)}
    <div className={s.actions}>{canEdit && !lead.legacy && <Button type="button" variant="outline" onClick={()=>setEdit(true)}><Pencil aria-hidden/>Edit details</Button>}{action}</div>
    <Facts title="Inquiry" rows={[['Interested in',lead.interest==='Interest pending' ? '' : lead.interest],
      ...(client || desk.clients?.length ? [['Client',client && (desk.clients?.some(({id})=>id===client.id)
        ? <RecordLink className="underline underline-offset-4" href={'/w/'+wid+'/operations/accounts?account='+client.id}>{client.name}</RecordLink> : client.name)] as [string,ReactNode]] : []),
      ['Source',lead.source],...(page ? [['Page',<FoundPage key="page" page={page}/>] as [string,ReactNode]] : []),
      ['Received',time(lead.received_at)],['Assigned',time(lead.owners?.find(owner=>!owner.until)?.from ?? lead.assigned_at)],['Qualified',time(lead.qualified_at)],
      ...(lead.customerSince ? [['Customer since',time(lead.customerSince)] as [string,ReactNode]] : []),...(dealValue(lead) ? [['Deal value',dealValue(lead)] as [string,ReactNode]] : []),
      ...(lead.contact ? [['Calls and messages',lead.contact.optOut ? 'Not allowed' : 'Allowed'] as [string,ReactNode]] : [])]}/>
    {[...new Set(fields.map(field=>field.section))].map(section=><Facts key={section} title={section}
      rows={fields.filter(field=>field.section===section).map(field=>[field.label,written(lead.fields?.[field.id])])}/>)}
    {viewer.permissions.includes('assign') && !lead.pending && !lead.legacy && <details className={r.section}><CrmSummary>Change the owner</CrmSummary>
      <RecordForm label="Change the owner" save={(data,done)=>save({...data,kind:'transfer',id:lead.id},done)}>
        <Ownership desk={desk} start={lead.owner_id || user} team={lead.team}/>
        <RecordField label="Reason" name="reason" required maxLength={500}/>
        <RecordActions submit="Change owner"/>
      </RecordForm></details>}
    {children}
  </>
}

/** Only what this person changes is sent, so a newer value that someone else saved stays. */
function Editor({lead,desk,viewer,contact}:{lead:Lead;desk:Desk;viewer:Viewer;contact:boolean}) {
  const [changed,setChanged]=useState<Answers>({})
  const answers={...lead.fields,...changed}
  const fields=openFields(desk,viewer,answers)
  const values=Object.fromEntries(Object.entries(changed).filter(([id])=>fields.some(field=>field.id===id)))
  return <>
    <input type="hidden" name="values" value={JSON.stringify(values)}/>
    {contact && <>
      <ContactInputs lead={lead}/>
      <RecordField label="Interested in" name="interest" defaultValue={lead.interest==='Interest pending' ? '' : lead.interest} maxLength={200} placeholder="Confirm with the customer"/>
    </>}
    <ClientField {...{desk,lead}}/>
    <FieldInputs {...{fields,answers,viewer}} shared change={(field,value)=>setChanged(old=>({...old,[field]:value}))}/>
  </>
}
