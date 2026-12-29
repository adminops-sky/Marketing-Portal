'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { Pencil, Plus } from 'lucide-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { DatePickerField } from '@/components/ui/date-picker'
import { FormSelect } from '@/components/ui/filter-select'
import { dayText } from '@/lib/portal-time'
import { RecordActions, RecordField, RecordForm, RecordLink } from '@/modules/workspace/record-sheet'
import { currencies, dealChanges, dealStage, dealStages, isOpen, lossReasons, openStages, sumDeals, type Deal } from './deal-stages'
import { displayTime, missing, type Desk, type Lead, type Save } from './journey'
import { money } from './report-data'
import { StagePicker } from './stage-picker'
import s from './sales.module.css'
import r from './record.module.css'

/** The deal whose form is open, `new` for a deal that does not exist yet, and the stage it starts with. */
export type DealForm={id:string;stage?:string}


export function Deals({lead,desk,wid,save,edit,form,setForm}:{
  lead:Lead;desk:Desk;wid:string;save:Save;edit:boolean;form?:DealForm;setForm:(form?:DealForm)=>void
}) {
  const summary=useRef<HTMLDivElement>(null), had=useRef(!!form)
  useEffect(()=>{
    // The form leaves with the focus, so a keyboard user would otherwise start again at the top.
    if (had.current && !form && document.activeElement===document.body) summary.current?.focus({preventScroll:true})
    had.current=!!form
  },[form])
  const deals=lead.deals ?? []
  const change=edit && dealChanges(lead,desk.config)
  // One form at a time, so opening another deal never drops what was typed.
  const idle=change && !form
  const pipeline=desk.config.pipelines.find(p=>p.id===lead.pipeline)
  // A win also qualifies the lead, so it waits for what the pipeline asks first.
  const winnable=!!lead.qualified_at || (['manual','criteria'].includes(pipeline?.method ?? desk.config.method) && !missing(lead,desk.config).length)
  const editor=(deal?:Deal)=><DealEditor key={(deal?.id ?? 'new')+(form?.stage ?? '')} {...{deal,winnable}} stage={form?.stage} cancel={()=>setForm()}
    name={lead.interest==='Interest pending' || deals.some(item=>item.name===lead.interest) ? '' : lead.interest} currency={deals.find(item=>item.currency)?.currency ?? 'EGP'}
    save={(data,done)=>save({...data,...(deal && {deal:deal.id}),kind:'deal',id:lead.id},()=>{ done();setForm() })}/>
  function clientLink(deal:Deal) {
    const path='/w/'+wid+'/operations/accounts', client=desk.clients?.find(({id})=>id===deal.client)
    if (client) return <span>Client: <RecordLink className="font-semibold underline underline-offset-4" href={path+'?account='+client.id}><bdi>{client.name}</bdi></RecordLink></span>
    // The form that opens reads the phone number, and that is logged. So nothing is loaded before the click.
    return desk.addClient && !deal.client && lead.contact && <RecordLink prefetch={false} className={buttonVariants({variant:'outline'})} data-slot="button"
      href={path+'?deal='+deal.id+'&lead='+lead.id}><Plus aria-hidden/>Create client</RecordLink>
  }
  const open=deals.filter(isOpen), won=deals.filter(deal=>deal.stage==='won')
  const active=([['Open',open],['Won',won]] as const).filter(([,rows])=>rows.length>0)
  return <>
    <div ref={summary} tabIndex={-1} className={s.actions}>
      {active.length>0 && <dl className={r.people}>{active.map(([label,rows])=><div key={label}><dt>{label}</dt>
        <dd>{rows.length} {rows.length===1 ? 'deal' : 'deals'}{sumDeals(rows).length>0 && ', '+money(sumDeals(rows))}</dd></div>)}</dl>}
      {idle && <Button type="button" className={active.length ? 'ms-auto' : undefined} variant={deals.length ? 'outline' : 'default'} onClick={()=>setForm({id:'new'})}><Plus aria-hidden/>New deal</Button>}
    </div>
    {form?.id==='new' && change && editor()}
    {!deals.length && form?.id!=='new' && <p className={r.quietText}>No deals yet. {change ? 'Add one when there is a real chance of a sale.' : ''}</p>}
    {lead.closed==='lost' && deals.some(deal=>deal.stage==='lost') && <p className={r.quietText}>Deals that were open closed with this lead. They come back if you move the lead to an open stage.</p>}
    {deals.length>0 && <ul className={r.deals} aria-label="Deals">{[...open,...won,...deals.filter(deal=>deal.stage==='lost')].map(deal=><li key={deal.id} style={{'--stage':dealStage(deal.stage)?.color} as React.CSSProperties}>
      {form?.id===deal.id && change ? editor(deal) : <>
        <div><strong><bdi>{deal.name}</bdi></strong><strong className="tabular-nums">{money(sumDeals([deal])) || 'No amount yet'}</strong></div>
        {isOpen(deal) && <span className={r.track} aria-hidden>{openStages.map((stage,index)=><i key={stage.id} data-done={index<=openStages.findIndex(item=>item.id===deal.stage) || undefined}/>)}</span>}
        <div>
          {idle && isOpen(deal) ? <StagePicker flat stages={dealStages} value={deal.stage} name={deal.name} pick={stage=>
            // Winning and losing need an answer first, so they open the form.
            openStages.some(item=>item.id===stage) ? save({kind:'deal',id:lead.id,deal:deal.id,stage}) : setForm({id:deal.id,stage})}/>
            : <span className={s.stagePicker} data-static><bdi>{dealStage(deal.stage)?.name}</bdi></span>}
          <small>{deal.closed_at ? 'Closed '+displayTime(deal.closed_at,desk.zone) : deal.expected ? 'Expected '+dayText(deal.expected,'UTC') : isOpen(deal) ? 'No expected date' : ''}</small>
          {desk.addTask && <RecordLink prefetch={false} className={buttonVariants({variant:'ghost'})} data-slot="button" aria-label={'Add task for '+deal.name}
            href={'/w/'+wid+'/operations/tasks?create=1&lead='+lead.id+'&deal='+deal.id}><Plus aria-hidden/>Add task</RecordLink>}
          {idle && deal.stage!=='won' && <Button type="button" variant="ghost" aria-label={'Edit '+deal.name} onClick={()=>setForm({id:deal.id})}><Pencil aria-hidden/>Edit</Button>}
          {deal.stage==='won' && clientLink(deal)}
        </div>
        {deal.reason && <p>Reason: <bdi>{deal.reason}</bdi></p>}
      </>}
    </li>)}</ul>}
  </>
}

function DealEditor({deal,stage:start,name,currency,winnable,save,cancel}:{
  deal?:Deal;stage?:string;name:string;currency:string;winnable:boolean;save:(data:Record<string,string>,done:()=>void)=>void;cancel:()=>void
}) {
  const [stage,setStage]=useState(start ?? deal?.stage ?? 'new')
  // An imported deal can have another currency, and it keeps it.
  const code=deal?.currency ?? currency
  return <RecordForm label={deal ? 'Edit deal' : 'New deal'} save={save}>
    <RecordField label="Deal name" name="name" autoFocus={!start} required maxLength={200} pattern=".*\S.*" title="Enter a name" defaultValue={deal?.name ?? name}/>
    <div className={s.pair}>
      <FormSelect label="Stage" name="stage" value={stage} onValueChange={setStage} options={dealStages.map(({id,name})=>({value:id,label:name,
        ...(id==='won' && !winnable && {disabled:true,detail:'Qualify the lead first'})}))}/>
      <DatePickerField label="Expected close" name="expected" defaultValue={deal?.expected ?? undefined}/>
      <RecordField label="Amount" name="value" autoFocus={start==='won'} type="number" min="0" step="0.01" required={stage==='won'} defaultValue={deal?.amount ?? undefined}/>
      <FormSelect label="Currency" name="currency" defaultValue={code} options={currencies.some(item=>item.value===code) ? currencies : [{value:code,label:code},...currencies]}/>
    </div>
    {stage==='lost' && <LossReason defaultValue={deal?.reason ?? undefined} autoFocus={start==='lost'} required/>}
    {stage==='won' && <p className={r.hint}>{winnable ? 'This moves the lead to Done deal. A won deal cannot be changed afterwards.' : 'Qualify the lead under Details first. Then this deal can be won.'}</p>}
    <RecordActions submit={stage==='won' ? 'Mark won' : stage==='lost' ? 'Mark lost' : deal ? 'Save deal' : 'Add deal'} cancel={cancel}/>
  </RecordForm>
}

export function LossReason(props:{defaultValue?:string;required?:boolean;autoFocus?:boolean;hint?:string}) {
  const id=useId()
  return <><RecordField label="Loss reason" name="reason" maxLength={500} list={id} {...props}/>
    <datalist id={id}>{lossReasons.map(reason=><option key={reason} value={reason}/>)}</datalist></>
}
