'use client'

import Link from 'next/link'
import { useState } from 'react'
import { BulkBar, countOf, useBulk } from '@/components/bulk-actions'
import { Button, buttonVariants } from '@/components/ui/button'
import { SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import type { BulkRow } from '@/lib/bulk'
import { RecordActions, RecordField, RecordForm, RecordSheet } from '@/modules/workspace/record-sheet'
import { Tag } from 'lucide-react'
import { changeLeadStates, saveJourneys } from './actions'
import { ratingLabels } from './filters'
import type { Desk } from './journey'
import { TagMenu } from './labels'
import { Ownership } from './record-details'
import { StagePicker } from './stage-picker'

type Props={wid:string;desk:Desk;user:string}

/** `review` is the address of Needs review, and `decides` holds the leads whose request this person may decide there. */
export function LeadBulkBar({remove,...props}:Props & {assign:boolean;move:boolean;create:boolean;remove:boolean;review:string;decides:string[]}) {
  return <BulkBar actions={[...(props.move ? [{label:'Rating',done:'rated',run:(rows:BulkRow[],rating:string)=>saveJourneys(props.wid,{kind:'rating',rating},rows),
    options:[...Object.entries(ratingLabels).map(([value,label])=>({value,label})),{value:'',label:'No rating'}]}] : []),...(remove ? [{label:'Delete',done:'moved to Deleted leads',run:changeLeadStates.bind(null,props.wid,false),
    confirm:'They leave the active lists and reports. You can restore them, with their history and follow-ups, from Deleted leads.'}] : [])]}>
    <Controls {...props}/>
  </BulkBar>
}

function Controls({wid,desk,user,assign,move,create,review,decides}:Props & {assign:boolean;move:boolean;create:boolean;review:string;decides:string[]}) {
  const {selected,pending,change}=useBulk()
  const [assigning,setAssigning]=useState(false)
  const leads=new Map(desk.leads.map(lead=>[lead.id,lead]))
  // The database gives a waiting lead away only through its request, and moves it only when it has an owner.
  const free=selected.filter(row=>!leads.get(row.id)?.pending)
  const movers=selected.filter(row=>!leads.get(row.id)?.pending || leads.get(row.id)?.owner_id)
  // Each pipeline has its own stages, so leads from two pipelines cannot move together.
  const pipelines=new Set(movers.map(row=>leads.get(row.id)?.pipeline))
  const stages=move && pipelines.size===1 ? desk.config.pipelines.find(p=>pipelines.has(p.id))?.stages.filter(stage=>stage.id!=='won') : undefined
  // The last of them can start to wait while the sheet is open.
  if (assigning && !free.length) setAssigning(false)
  return <>
    {assign && free.length>0 && <Button size="lg" disabled={pending} onClick={()=>setAssigning(true)}>Assign</Button>}
    {assign && free.length<selected.length && <span>{selected.some(row=>decides.includes(row.id)) ? <>Assign waiting leads in <Link className="quiet-link" href={review}>Needs review</Link>.</> : 'A manager still has to assign the waiting leads.'}</span>}
    {stages && <StagePicker stages={stages} disabled={pending} pick={stage=>change(rows=>saveJourneys(wid,{kind:'move',stage},rows),'moved',{rows:movers})}/>}
    {move && <TagMenu tags={desk.listing.tags ?? []} create={create} title="Add or remove tags" disabled={pending} className={buttonVariants({variant:'outline',size:'lg'})}
      save={tags=>change(rows=>saveJourneys(wid,{kind:'tags',...tags},rows),tags.add.length ? 'tagged' : 'updated')}><Tag aria-hidden/>Tags</TagMenu>}
    <AssignSheet {...{wid,desk,user}} rows={assigning ? free : []} close={()=>setAssigning(false)}/>
  </>
}

/** Opens as soon as there are leads to assign. */
export function AssignSheet({rows,close,...props}:Props & {rows:BulkRow[];close:()=>void}) {
  const {pending}=useBulk()
  return <RecordSheet open={rows.length>0} busy={pending} close={close} away={close}>{rows.length>0 && <AssignLeads {...props} rows={rows} done={close}/>}</RecordSheet>
}

function AssignLeads({wid,desk,user,rows,done}:Props & {rows:BulkRow[];done:()=>void}) {
  const {error,change}=useBulk()
  const lead=rows.length===1 ? desk.leads.find(item=>item.id===rows[0].id) : undefined
  return <>
    <SheetHeader><SheetTitle>Assign {lead ? lead.contact?.name || lead.source : countOf(rows.length,'lead')}</SheetTitle>
      <SheetDescription>The new owner gets a notification. Scheduled follow-ups move with the lead.</SheetDescription></SheetHeader>
    <RecordForm label="Assign" save={owner=>change(picked=>saveJourneys(wid,{kind:'transfer',...owner},picked),'assigned',{rows,close:done})}>
      <Ownership desk={desk} lead={lead} user={user}/>
      <RecordField label="Reason" name="reason" required maxLength={500} placeholder="Balance workload, territory change…"/>
      {error && <p role="alert" className="action-error">{error}</p>}
      <RecordActions submit="Assign"/>
    </RecordForm>
  </>
}
