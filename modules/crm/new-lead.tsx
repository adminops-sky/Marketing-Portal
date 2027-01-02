'use client'

import { useState } from 'react'
import { FormSelect } from '@/components/ui/filter-select'
import { SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { RecordActions, RecordField, RecordForm } from '@/modules/workspace/record-sheet'
import { CrmSummary } from './disclosure'
import type { Answers, Desk, Lead, Save } from './journey'
import { ClientField, ContactInputs, contactValues, FieldInputs, fillable, Ownership } from './record-details'
import type { Viewer } from './roles'
import s from './sales.module.css'
import r from './record.module.css'

type Props={desk:Desk;viewer:Viewer;user:string;configured?:boolean
  /** The lead whose person asks again. */
  from?:Lead|null}

export function NewLead({save,done,...props}:Props & {save:Save;done:(id?:string)=>void}) {
  return <>
    <SheetHeader><SheetTitle>New lead</SheetTitle><SheetDescription>Create an inquiry or link it to a confirmed contact.</SheetDescription></SheetHeader>
    <RecordForm label="New lead" save={({values='{}',...data},stored)=>save({...contactValues(data),kind:'create',values:JSON.parse(values)},id=>{ stored();done(id) })}><Fields {...props}/></RecordForm>
  </>
}

function Fields({desk,viewer,user,from,configured}:Props) {
  const contacts=[...new Map([...(from ? [from] : []),...desk.leads].filter(lead=>lead.person && lead.contact).map(lead=>[lead.person!,lead])).values()]
  const [person,setPerson]=useState(from?.person ?? '')
  const [answers,setAnswers]=useState<Answers>({})
  const [client,setClient]=useState('')
  // An existing contact keeps the details already on file, so a question that depends on one of them is not asked here.
  const fields=fillable(desk,viewer,answers).filter(field=>!person || (field.target==='lead'
    && desk.config.fields.find(({id})=>id===field.when?.field)?.target!=='contact'))
  const values=Object.fromEntries(fields.flatMap(field=>answers[field.id]==null || answers[field.id]==='' ? [] : [[field.id,answers[field.id]]]))
  const {selection,pipelines}=desk.config
  return <>
    <input type="hidden" name="values" value={JSON.stringify(values)}/>
    {contacts.length>0 && <FormSelect label="Contact" name="person" value={person} onValueChange={setPerson} options={[{value:'',label:'New contact'},
      ...contacts.map(lead=>({value:lead.person!,label:lead.contact!.name,detail:lead.contact!.phone ?? lead.contact!.hidden}))]}/>}
    <fieldset className={r.group}><legend>Contact details</legend>
      {!person ? <ContactInputs/> : <p className={r.quietText}>This inquiry will use the selected contact’s existing details.</p>}</fieldset>
    <fieldset className={r.group}><legend>Inquiry details</legend>
      <RecordField label="Interested in" name="interest" required maxLength={200} placeholder="What is the customer asking about?"/>
      <div className={s.pair}>
        <RecordField label="Source" name="source" defaultValue="Manual" required maxLength={80}/>
        {viewer.permissions.includes('assign') && <FormSelect label="Pipeline" name="pipeline" required={selection==='manual'} placeholder={selection==='manual' ? 'Choose a pipeline' : undefined} defaultValue=""
          options={[...(selection==='manual' ? [] : [{value:'',label:selection==='default' ? 'Workspace default' : 'Automatic'}]),...pipelines.map(({id,name})=>({value:id,label:name}))]}/>}
        <ClientField desk={desk} pick={setClient}/>
      </div>
      <details><CrmSummary>Campaign and form</CrmSummary><div className={s.pair}><RecordField label="Campaign" name="campaign"/><RecordField label="Form" name="form"/></div></details>
    </fieldset>
    <FieldInputs {...{fields,answers,viewer}} change={(field,value)=>setAnswers(old=>({...old,[field]:value}))}/>
    {viewer.permissions.includes('assign') && <fieldset className={r.group}><legend>Assignment</legend>
      {/* The database sends the lead to the team of its client, also in a workspace that never saved assignment settings. */}
      <Ownership desk={desk} start={user} configured={configured || desk.clients?.find(({id})=>id===client)?.routed}/></fieldset>}
    <RecordActions submit="Create lead"/>
  </>
}
