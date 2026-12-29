'use client'

import { useState } from 'react'
import { BulkBar, countOf, useBulk } from '@/components/bulk-actions'
import { Button, buttonVariants } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Input } from '@/components/ui/input'
import type { BulkRow } from '@/lib/bulk'
import { Tag } from 'lucide-react'
import { changeLeadStates, saveJourneys } from './actions'
import { ratingLabels } from './filters'
import type { Desk } from './journey'
import { TagMenu } from './labels'
import { Ownership } from './record-details'
import { StagePicker } from './stage-picker'
import s from './sales.module.css'

type Props={wid:string;desk:Desk;user:string}

export function LeadBulkBar({remove,...props}:Props & {assign:boolean;move:boolean;create:boolean;remove:boolean}) {
  return <BulkBar actions={[...(props.move ? [{label:'Rating',done:'rated',run:(rows:BulkRow[],rating:string)=>saveJourneys(props.wid,{kind:'rating',rating},rows),
    options:[...Object.entries(ratingLabels).map(([value,label])=>({value,label})),{value:'',label:'No rating'}]}] : []),...(remove ? [{label:'Delete',done:'moved to Deleted leads',run:changeLeadStates.bind(null,props.wid,false),
    confirm:'They leave the active lists and reports. You can restore them, with their history and follow-ups, from Deleted leads.'}] : [])]}>
    <Controls {...props}/>
  </BulkBar>
}

function Controls({wid,desk,user,assign,move,create}:Props & {assign:boolean;move:boolean;create:boolean}) {
  const {selected,pending,change}=useBulk()
  const [assigning,setAssigning]=useState(false)
  // Each pipeline has its own stages, so leads from two pipelines cannot move together.
  const pipelines=new Set(desk.leads.filter(lead=>selected.some(row=>row.id===lead.id)).map(lead=>lead.pipeline))
  const stages=move && pipelines.size===1 ? desk.config.pipelines.find(p=>pipelines.has(p.id))?.stages.filter(stage=>stage.id!=='won') : undefined
  return <>
    {assign && <Button size="lg" disabled={pending} onClick={()=>setAssigning(true)}>Assign</Button>}
    {stages && <StagePicker stages={stages} disabled={pending} pick={stage=>change(rows=>saveJourneys(wid,{kind:'move',stage},rows),'moved')}/>}
    {move && <TagMenu tags={desk.listing.tags ?? []} create={create} title="Add or remove tags" disabled={pending} className={buttonVariants({variant:'outline',size:'lg'})}
      save={tags=>change(rows=>saveJourneys(wid,{kind:'tags',...tags},rows),tags.add.length ? 'tagged' : 'updated')}><Tag aria-hidden/>Tags</TagMenu>}
    <AssignSheet {...{wid,desk,user}} rows={assigning ? selected : []} close={()=>setAssigning(false)}/>
  </>
}

/** Opens as soon as there are leads to assign. */
export function AssignSheet({rows,close,...props}:Props & {rows:BulkRow[];close:()=>void}) {
  return <Sheet open={rows.length>0} onOpenChange={open=>{if (!open) close()}}>
    <SheetContent className={s.sheet}><div className={s.content}>{rows.length>0 && <AssignLeads {...props} rows={rows} done={close}/>}</div></SheetContent>
  </Sheet>
}

function AssignLeads({wid,desk,user,rows,done}:Props & {rows:BulkRow[];done:()=>void}) {
  const {pending,error,change}=useBulk()
  const lead=rows.length===1 ? desk.leads.find(item=>item.id===rows[0].id) : undefined
  return <>
    <SheetHeader><SheetTitle>Assign {lead ? lead.contact?.name || lead.source : countOf(rows.length,'lead')}</SheetTitle>
      <SheetDescription>The new owner gets a notification. Scheduled follow-ups move with the lead.</SheetDescription></SheetHeader>
    <form className={s.form} onSubmit={event=>{
      event.preventDefault()
      const owner=Object.fromEntries(new FormData(event.currentTarget))
      change(picked=>saveJourneys(wid,{kind:'transfer',...owner},picked),'assigned',{rows,close:done})
    }}>
      <Ownership desk={desk} lead={lead} user={user}/>
      <label>Reason<Input required name="reason" maxLength={500} placeholder="Balance workload, territory change…"/></label>
      {error && <p role="alert" className="action-error">{error}</p>}
      <Button type="submit" disabled={pending}>{pending ? 'Assigning…' : 'Assign'}</Button>
    </form>
  </>
}
