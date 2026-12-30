'use client'

import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { RecordActions, RecordField, RecordForm, RecordLink } from '@/modules/workspace/record-sheet'
import { editable, missing, type Desk, type Lead, type Save } from './journey'
import type { Viewer } from './roles'
import r from './record.module.css'

/** What still has to happen before the lead counts as qualified, handed over or a customer. Nothing when all of it is done. */
export function Qualification({desk,lead,viewer,user,save,wid}:{desk:Desk;lead:Lead;viewer:Viewer;user:string;save:Save;wid:string}) {
  const pl=desk.config.pipelines.find(p=>p.id===lead.pipeline)
  const can=(permission:string)=>viewer.permissions.includes(permission)
  const edit=editable(lead,user,viewer.permissions)
  const qualifying=!lead.closed && !lead.qualified_at
  const handoff=!lead.closed && !!lead.qualified_at && can('assign') && pl?.goal!=='sale' && !lead.handoff_at
  const convert=edit && desk.config.conversion==='manual' && !lead.customerSince && !!lead.contact
  if (!pl || !(qualifying || handoff || convert)) return null
  const method=pl.method ?? desk.config.method
  const incomplete=missing(lead,desk.config)
  const action=(kind:string)=>save({kind,id:lead.id})
  return <section className={r.section}>
    <h3>Qualification</h3>
    {qualifying && <>
      <p className={r.quietText}>{method==='ai' ? 'The assistant checks the answers and a person confirms.' : method==='review' ? 'A manager approves it.' : method==='criteria' ? 'It needs the answers below.' : 'Your own judgement decides.'}</p>
      {incomplete.length>0 && <p>Missing information: {incomplete.map(f=>f.label+(f.readonly ? ' (ask a manager)' : '')).join(', ')}</p>}
      {(method==='criteria'||method==='ai') && pl.criteria?.map((rule,i)=>{
        const field=desk.config.fields.find(f=>f.id===rule.field)
        if (!field) return <p key={i}>Ask a manager to review a restricted field.</p>
        const value=lead.fields?.[rule.field]
        const ok=value!=null && value!=='' && (rule.op==='eq' ? (Array.isArray(value) ? value.includes(rule.value) : String(value)===rule.value)
          : rule.op==='gte' ? Number(value)>=Number(rule.value) : Number(value)<=Number(rule.value))
        return <p key={i}>{ok ? 'Met' : 'Needed'}: {field.label} {rule.op==='eq' ? '=' : rule.op==='gte' ? '≥' : '≤'} {rule.value}</p>
      })}
      {lead.review==='pending' ? <><p>Awaiting manager review</p>
        {can('approve') && lead.submitted_by!==user && <>
          <Button onClick={()=>action('approve')}>Approve qualification</Button>
          <RecordForm label="Return to agent" save={(data,done)=>save({...data,id:lead.id,kind:'return'},done)}>
            <RecordField label="Reason for return" name="reason" required/><RecordActions submit="Return to agent"/>
          </RecordForm>
        </>}
        {edit && lead.submitted_by===user && <Button variant="outline"
          onClick={()=>save({kind:'return',id:lead.id,reason:'Withdrawn by the sender'})}>Withdraw request</Button>}
      </> : edit && <>
        {method==='ai' ? <>
          {can('ai') && <RecordLink className="underline" href={'/w/'+wid+'/crm/assistant?lead='+lead.id}>Review qualification with AI</RecordLink>}
          {can('approve') ? <Button variant="outline" disabled={!!incomplete.length}
            onClick={()=>save({kind:'qualify',id:lead.id,manualReview:true})}>Confirm after manual review</Button>
            : <p>If the assistant is unavailable, ask a manager to review the criteria.</p>}
        </> : <Button onClick={()=>action('qualify')} disabled={!!incomplete.length}>{method==='review' ? 'Request review' : 'Qualify lead'}</Button>}
        {can('assign') && desk.config.pipelines.length>1 && <FormSelect label="Pipeline" value={pl.id} onValueChange={pipeline=>save({kind:'pipeline',id:lead.id,pipeline})}
          options={desk.config.pipelines.map(p=>({value:p.id,label:p.name}))}/>}
      </>}
    </>}
    {handoff && <Button onClick={()=>action('accept')}>Accept handoff</Button>}
    {convert && <Button onClick={()=>action('convert')}>Mark as customer</Button>}
  </section>
}
