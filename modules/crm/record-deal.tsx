'use client'

import { Button } from '@/components/ui/button'
import { DatePickerField } from '@/components/ui/date-picker'
import { FormSelect } from '@/components/ui/filter-select'
import { RecordActions, RecordField, RecordForm, RecordLink } from '@/modules/workspace/record-sheet'
import { CrmSummary } from './disclosure'
import { dealValue } from './lead-rows'
import { editable, missing, type Desk, type Lead, type Save } from './journey'
import type { Viewer } from './roles'
import { phaseOf } from './stages'
import s from './sales.module.css'
import r from './record.module.css'

const lossReasons=['Opted our rival','Price is too high','Junk Lead','Not interested','No requirement','Need only in future',
  'Product not satisfying','No proper follow-up','Appointment missed']

/** Qualification and the lead's one deal. Phase 6 gives each deal its own record. */
export function DealPanel({desk,lead,viewer,user,save,wid}:{desk:Desk;lead:Lead;viewer:Viewer;user:string;save:Save;wid:string}) {
  const pl=desk.config.pipelines.find(p=>p.id===lead.pipeline)
  if (!pl) return null
  const method=pl.method ?? desk.config.method
  const incomplete=missing(lead,desk.config)
  const assign=viewer.permissions.includes('assign')
  const edit=editable(lead,user,viewer.permissions)
  const action=(kind:string)=>save({kind,id:lead.id})
  const lost=pl.stages.filter(st=>phaseOf(st)==='unqualified')
  return <section className={r.section}>
    <h3>{pl.name}: {pl.stages.find(st=>st.id===lead.stage)?.name}</h3>
    {!lead.closed && !lead.qualified_at && <>
      <p>Qualification: {method==='ai' ? 'AI-assisted' : method==='review' ? 'Manager approval' : method==='criteria' ? 'Criteria' : 'Manual'}</p>
      {incomplete.length>0 && <p>Missing information: {incomplete.map(f=>f.label+(f.readonly ? ' (ask a manager)' : '')).join(', ')}</p>}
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
          <RecordForm label="Return to agent" save={(data,done)=>save({...data,id:lead.id,kind:'return'},done)}>
            <RecordField label="Reason for return" name="reason" required/><RecordActions submit="Return to agent"/>
          </RecordForm>
        </>}
      </> : edit && <>
        {method==='ai' ? <>
          {viewer.permissions.includes('ai') && <RecordLink className="underline" href={'/w/'+wid+'/crm/assistant?lead='+lead.id}>Review qualification with AI</RecordLink>}
          {viewer.permissions.includes('approve') ? <Button variant="outline" disabled={!!incomplete.length}
            onClick={()=>save({kind:'qualify',id:lead.id,manualReview:true})}>Confirm after manual review</Button>
            : <p>If the assistant is unavailable, ask a manager to review the criteria.</p>}
        </> : <Button onClick={()=>action('qualify')} disabled={!!incomplete.length}>{method==='review' ? 'Request review' : 'Qualify lead'}</Button>}
        {assign && <FormSelect label="Pipeline" value={pl.id} onValueChange={pipeline=>save({kind:'pipeline',id:lead.id,pipeline})}
          options={desk.config.pipelines.map(p=>({value:p.id,label:p.name}))}/>}
      </>}
    </>}
    {!lead.closed && lead.qualified_at && assign && pl.goal!=='sale' && !lead.handoff_at &&
      <Button onClick={()=>action('accept')}>Accept handoff</Button>}
    {edit && !lead.closed && pl.goal!=='handoff' && <RecordForm label="Deal" save={(data,done,button)=>save({...data,id:lead.id,kind:button ?? 'deal'},done)}>
      <div className={s.pair}>
        <RecordField label="Deal value" type="number" min="0" step="0.01" required name="value" defaultValue={lead.deal?.value}/>
        <RecordField label="Currency" required name="currency" pattern="[A-Z]{3}" title="Three capital letters, such as EGP" defaultValue={lead.deal?.currency ?? 'EGP'}/>
      </div>
      <DatePickerField label="Expected close" name="expected" defaultValue={lead.deal?.expected}/>
      <RecordActions submit="Save deal">
        {(lead.qualified_at || (['manual','criteria'].includes(method) && !incomplete.length)) && <Button type="submit" variant="outline" value="won">Mark won</Button>}</RecordActions>
    </RecordForm>}
    {edit && !lead.closed && pl.goal!=='handoff' && lead.review!=='pending' && <details><CrmSummary>Close as lost</CrmSummary>
      <RecordForm label="Close as lost" save={(data,done)=>save({...data,kind:'lost',id:lead.id},done)}>
        {lost.length>0 && <FormSelect label="Stage" name="stage" defaultValue={lead.qualified_at && lost.some(st=>st.id==='qualified-lost') ? 'qualified-lost' : lost[0].id}
          options={lost.map(st=>({value:st.id,label:st.name}))}/>}
        <RecordField label="Loss reason" name="reason" required list="loss-reasons"/>
        <datalist id="loss-reasons">{lossReasons.map(reason=><option key={reason} value={reason}/>)}</datalist>
        <RecordActions submit="Mark lost"/>
      </RecordForm></details>}
    {lead.closed && <p>{['Closed as '+lead.closed,dealValue(lead),lead.deal?.reason].filter(Boolean).join(', ')}</p>}
    {lead.closed==='lost' && edit && <p>Choose an open stage to reopen this lead.</p>}
    {edit && desk.config.conversion==='manual' && !lead.customerSince && lead.contact && <Button onClick={()=>action('convert')}>Mark as customer</Button>}
  </section>
}
