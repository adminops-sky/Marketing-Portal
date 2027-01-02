'use client'

import { useState } from 'react'
import { BulkBar, countOf, useBulk } from '@/components/bulk-actions'
import { Button, buttonVariants } from '@/components/ui/button'
import { SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import type { BulkRow } from '@/lib/bulk'
import { FormSelect } from '@/components/ui/filter-select'
import { RecordActions, RecordField, RecordForm, RecordSheet } from '@/modules/workspace/record-sheet'
import { Tag } from 'lucide-react'
import { changeLeadStates, saveJourneys } from './actions'
import { ratingLabels } from './filters'
import type { Desk } from './journey'
import { TagMenu } from './labels'
import { NoAgents } from './no-agents'
import { Ownership } from './record-details'
import type { RoutingData } from './routing-types'
import { StagePicker } from './stage-picker'

type Props={wid:string;routing?:RoutingData;desk:Pick<Desk,'config'|'staff'|'leads'>}
type Can={assign?:boolean;move?:boolean;create?:boolean;tags?:string[]}

/** A row of a lead that waits has its request as `version`, when this person may decide it. */
export function LeadBulkBar({remove,...props}:Props & Can & {remove?:boolean}) {
  return <BulkBar actions={[...(props.move ? [{label:'Rating',done:'rated',run:(rows:BulkRow[],rating:string)=>saveJourneys(props.wid,{kind:'rating',rating},rows),
    options:[...Object.entries(ratingLabels).map(([value,label])=>({value,label})),{value:'',label:'No rating'}]}] : []),...(remove ? [{label:'Delete',done:'moved to Deleted leads',run:changeLeadStates.bind(null,props.wid,false),
    confirm:'They leave the active lists and reports. You can restore them, with their history and follow-ups, from Deleted leads.'}] : [])]}>
    <Controls {...props}/>
  </BulkBar>
}

function Controls({wid,desk,routing,assign,move,create=false,tags=[]}:Props & Can) {
  const {selected,pending,change}=useBulk()
  // As they were when the sheet opened, so a request that somebody else decides meanwhile is refused.
  const [assigning,setAssigning]=useState<BulkRow[]>([])
  const leads=new Map(desk.leads.map(lead=>[lead.id,lead]))
  // The database gives a waiting lead away only through its request, and moves it only when it has an owner.
  const free=selected.filter(row=>row.version || !leads.get(row.id)?.pending)
  const movers=selected.filter(row=>!leads.get(row.id)?.pending || leads.get(row.id)?.owner_id)
  // Each pipeline has its own stages, so leads from two pipelines cannot move together.
  const pipelines=new Set(movers.map(row=>leads.get(row.id)?.pipeline))
  const stages=move && pipelines.size===1 ? desk.config.pipelines.find(p=>pipelines.has(p.id))?.stages.filter(stage=>stage.id!=='won') : undefined
  const giving=assigning.filter(row=>free.some(item=>item.id===row.id))
  // The last of them can start to wait while the sheet is open.
  if (assigning.length && !giving.length) setAssigning([])
  return <>
    {assign && free.length>0 && <Button size="lg" disabled={pending} onClick={()=>setAssigning(free)}>Assign</Button>}
    {assign && free.length<selected.length && <span>A manager still has to assign the waiting leads.</span>}
    {stages && <StagePicker stages={stages} disabled={pending} pick={stage=>change(rows=>saveJourneys(wid,{kind:'move',stage},rows),'moved',{rows:movers})}/>}
    {move && <TagMenu tags={tags} create={create} title="Add or remove tags" disabled={pending} className={buttonVariants({variant:'outline',size:'lg'})}
      save={tags=>change(rows=>saveJourneys(wid,{kind:'tags',...tags},rows),tags.add.length ? 'tagged' : 'updated')}><Tag aria-hidden/>Tags</TagMenu>}
    <AssignSheet {...{wid,desk,routing}} rows={giving} close={()=>setAssigning([])}/>
  </>
}

/** Opens as soon as there are leads to assign. */
export function AssignSheet({rows,close,...props}:Props & {rows:BulkRow[];close:()=>void}) {
  const {pending}=useBulk()
  return <RecordSheet open={rows.length>0} busy={pending} close={close} away={close}>{rows.length>0 && <AssignLeads {...props} rows={rows} done={close}/>}</RecordSheet>
}

function AssignLeads({wid,desk,routing,rows,done}:Props & {rows:BulkRow[];done:()=>void}) {
  const {error,change}=useBulk()
  // A refusal from an earlier opening is not about this one.
  const [sent,setSent]=useState(false)
  const requests=routing?.reviews.filter(review=>rows.some(row=>row.version===review.id)) ?? []
  const request=rows.length===1 ? requests[0] : undefined
  const lead=rows.length===1 && !request ? desk.leads.find(item=>item.id===rows[0].id) : undefined
  // The same people as the database accepts: agents for a lead that waits, and for every lead once the assignment settings are saved.
  // While there are no agents, an administrator may take the ones that wait.
  const configured=routing?.configured
  const owner=(id:string)=>requests.length===rows.length && requests.every(item=>item.current===id)
  const staff=routing && (requests.length || configured)
    ? routing.staff.filter(member=>(member.agent || (member.manual && (!configured || requests.length===rows.length))) && !owner(member.id)) : desk.staff
  const start=staff.find(member=>member.id===lead?.owner_id) ?? (staff.length===1 ? staff[0] : undefined)
  const owned=requests.filter(item=>item.current).length
  const first=requests.length===rows.length && requests.every(item=>!item.current && item.reason!=='Owner left')
  return <>
    <SheetHeader><SheetTitle>Assign <bdi>{rows.length===1 ? rows[0].name : countOf(rows.length,'lead')}</bdi></SheetTitle>
      <SheetDescription>The new owner gets a notification. Scheduled follow-ups move with the lead.</SheetDescription></SheetHeader>
    {routing && staff!==desk.staff && <NoAgents wid={wid} staff={routing.staff} none={!staff.length}/>}
    {owned>0 && <p className="text-sm">{countOf(owned,'lead')} {owned===1 ? 'has an owner now and changes' : 'have an owner now and change'} hands.</p>}
    {staff.length>0 && <RecordForm label="Assign" save={owner=>{ setSent(true);change(picked=>saveJourneys(wid,{kind:'transfer',...owner},picked),'assigned',{rows,close:done}) }}>
      <Ownership desk={{staff}} start={start?.id ?? ''} team={request?.team ?? lead?.team}/>
      {requests.some(item=>item.pipeline) && <FormSelect label="Pipeline" name="pipeline" required placeholder="Choose a pipeline"
        options={desk.config.pipelines.map(({id,name})=>({value:id,label:name}))}/>}
      <RecordField label="Reason" name="reason" required maxLength={500} defaultValue={first ? 'First assignment' : undefined} placeholder="Balance workload, territory change…"/>
      {sent && error && <p role="alert" className="action-error">{error}</p>}
      <RecordActions submit="Assign"/>
    </RecordForm>}
  </>
}
