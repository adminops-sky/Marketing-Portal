'use client'

import { useTransition } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { saveJourneys } from './actions'
import { saved, useActionError } from './feedback'
import type { Command, Desk } from './journey'
import { Ownership } from './record'
import { StagePicker } from './stage-picker'
import s from './sales.module.css'

const leads=(n:number)=>n+(n===1 ? ' lead' : ' leads')

function useBulk(wid:string,ids:string[],done:()=>void) {
  const [pending,start]=useTransition()
  const [error,setError]=useActionError()
  const run=(cmd:Command,verb:string)=>start(async()=>{
    setError()
    const result=await saveJourneys(wid,ids,cmd).catch(()=>({saved:0,error:'Could not confirm the change. Refresh before retrying.'}))
    if (result.saved) saved(leads(result.saved)+' '+verb+'.')
    if (result.error) setError(leads(ids.length-result.saved)+' not changed. '+result.error)
    else done()
  })
  return {pending,error,run}
}

export function BulkBar({wid,desk,ids,assign,clear}:{wid:string;desk:Desk;ids:string[];assign?:()=>void;clear:()=>void}) {
  const {pending,error,run}=useBulk(wid,ids,clear)
  const pipelines=new Set(desk.leads.filter(lead=>ids.includes(lead.id)).map(lead=>lead.pipeline))
  const stages=pipelines.size===1 ? desk.config.pipelines.find(p=>pipelines.has(p.id))?.stages.filter(stage=>stage.id!=='won') : undefined
  return <div className={s.bulk} role="group" aria-label="Selected leads">
    <strong role="status">{leads(ids.length)} selected</strong>
    {assign && <Button disabled={pending} onClick={assign}>Assign</Button>}
    {stages && <StagePicker stages={stages} disabled={pending} pick={stage=>run({kind:'move',stage},'moved')}/>}
    <Button variant="ghost" disabled={pending} onClick={clear}><X aria-hidden/>Clear</Button>
    {error && <p role="alert">{error}</p>}
  </div>
}

export function AssignLeads({wid,desk,user,ids,done}:{wid:string;desk:Desk;user:string;ids:string[];done:()=>void}) {
  const {pending,error,run}=useBulk(wid,ids,done)
  const lead=ids.length===1 ? desk.leads.find(item=>item.id===ids[0]) : undefined
  return <>
    <SheetHeader><SheetTitle>Assign {lead ? lead.contact?.name || lead.source : leads(ids.length)}</SheetTitle>
      <SheetDescription>The new owner gets a notification. Scheduled follow-ups move with the lead.</SheetDescription></SheetHeader>
    <form className={s.form} onSubmit={event=>{
      event.preventDefault()
      run({kind:'transfer',...Object.fromEntries(new FormData(event.currentTarget))},'assigned')
    }}>
      <Ownership desk={desk} lead={lead} user={user}/>
      <label>Reason<input required name="reason" maxLength={500} placeholder="Balance workload, territory change…"/></label>
      {error && <p role="alert">{error}</p>}
      <Button type="submit" disabled={pending}>{pending ? 'Assigning…' : 'Assign'}</Button>
    </form>
  </>
}
