'use client'

import Link from 'next/link'
import { useTransition } from 'react'
import { ArrowLeft, RotateCcw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { BulkBar, BulkPick, BulkPickAll, BulkRows } from '@/components/bulk-actions'
import { ListRows, TablePanel } from '@/components/data-table'
import { Pagination } from '@/components/pagination'
import { FilterForm } from '@/components/filter-form'
import { Button, buttonVariants } from '@/components/ui/button'
import { RecordRemovalDialog } from '@/modules/workspace/record-controls'
import { changeLeadState, changeLeadStates } from './actions'
import { useActionError } from './feedback'
import { filterQuery, shortNumber } from './filters'
import { crmViews } from './pages'
import { PhoneNumber } from './phone-number'
import s from './sales.module.css'

type Entry = {
  id:string; name:string|null; phone:string|null; hidden?:string|null; source:string; team:string; owner:string|null
  interest:string|null; receivedAt:string; deletedAt:string|null; deletedBy:string|null
  closed:string|null
}
export type DeletedLead = Entry
export type RecoveryPage = {rows:Entry[];total:number;size:number}

export function RecoveryLink({wid}:{wid:string}) {
  return <Link className={buttonVariants({variant:'outline'})} href={'/w/'+wid+'/'+crmViews.crmLeads.path+filterQuery({state:'deleted'})}>
    <Trash2 aria-hidden/>Deleted leads
  </Link>
}

export function DeleteLead({wid,id,name,interest}:{wid:string;id:string;name:string;interest:string|null}) {
  return <RecordRemovalDialog label="Delete lead" accessibleLabel={'Delete lead '+name} pendingLabel="Deleting…"
    size="icon" triggerVariant="ghost" description={<>Move <strong className="wrap-anywhere"><bdi>{name}</bdi>{interest && ' · '+interest}</strong> to Deleted leads?
      This removes the inquiry from active lists and reports. You can restore its history and follow-ups later.</>}
    action={async()=>{
      const error=await changeLeadState(wid,id,null).catch(()=>'Connection lost. Refresh to check the lead.')
      if (error) toast.error(error)
      else toast.success('Lead deleted',{description:'You can restore it from Deleted leads.'})
      return error
    }}/>
}

function RestoreLead({wid,row}:{wid:string;row:Entry}) {
  const [busy,start]=useTransition()
  const [error,report]=useActionError()
  return <div className="grid gap-1">
    <Button variant="outline" disabled={busy} aria-label={'Restore lead '+(row.name || row.source)}
      onClick={()=>start(async()=>{
        if (!row.deletedAt) return
        const issue=await changeLeadState(wid,row.id,row.deletedAt).catch(()=>'Connection lost. Refresh to check the lead.')
        report(issue)
        if (!issue) toast.success('Lead restored',{description:'The inquiry is back in Leads.'})
      })}>
      <RotateCcw aria-hidden/>{busy?'Restoring…':'Restore'}
    </Button>
    {error && <p className="max-w-48 text-xs text-destructive" role="alert">{error}</p>}
  </div>
}

const date=new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'})
export const recoveryPick=(row:Entry)=>({id:row.id,name:(row.name || row.source)+' · '+row.id.slice(0,8),version:row.deletedAt ?? undefined})
export const restoreAction=(wid:string)=>({label:'Restore',done:'restored',run:changeLeadStates.bind(null,wid,true)})

export function RecoveryRow({wid,row}:{wid:string;row:Entry}) {
  return <div className={s.recoveryRow}>
    <span data-pick><BulkPick id={row.id}/></span>
    <div><strong className="record-number"><bdi>{row.name || row.interest || row.source}</bdi></strong>
      <div><PhoneNumber wid={wid} id={row.id} contact={row} name={row.name || row.source}/></div>
      <small>{row.source}{row.name && row.interest && ' · '+row.interest}</small>
      <small>Ref {row.id.slice(0,8)}{row.closed && ' · '+row.closed}</small></div>
    <div><small>Owner</small>{row.owner || 'No owner listed'}<small>{row.team}</small></div>
    <div className="text-sm">{row.deletedAt?'Deleted':'Received'}<small>{date.format(new Date(row.deletedAt || row.receivedAt))}</small>
      {row.deletedBy && <small>By {row.deletedBy}</small>}</div>
    {row.deletedAt ? <RestoreLead wid={wid} row={row}/> :
      <DeleteLead wid={wid} id={row.id} name={row.source+' · '+row.id.slice(0,8)} interest={row.interest}/>}
  </div>
}

export function LeadRecovery({wid,deleted,data,term,index,contacts}:{
  wid:string;deleted:boolean;data:RecoveryPage;term:string;index:number;contacts:boolean
}) {
  const path='/w/'+wid+'/'+crmViews.crmLeads.path, state=deleted ? 'deleted' : undefined
  const href=(p:number,size=data.size)=>path+filterQuery({q:term,state,size:String(size)},p-1)
  return <BulkRows noun="lead" rows={data.rows.map(recoveryPick)}><section className={s.desk}>
    <div className={s.toolbar}>
      <FilterForm action={path} role="search" className={s.recoverySearch}>
        <input key={term} type="search" name="q" maxLength={120} defaultValue={term} aria-label={deleted?'Search deleted leads':'Search leads'}
          placeholder={contacts?'Name, phone or source':'Source or reference'}/>
        <input type="hidden" name="size" value={data.size}/>{deleted && <input type="hidden" name="state" value="deleted"/>}
        <Button type="submit" variant="outline">Search</Button>
        {term && <Link className="quiet-link" href={path+filterQuery({state,size:String(data.size)})}>Clear search</Link>}
      </FilterForm>
      {deleted ? <Link href={path} className={buttonVariants({variant:'outline'})}><ArrowLeft aria-hidden/>Back to leads</Link> : <RecoveryLink wid={wid}/>}
    </div>
    <TablePanel fill label="Lead list"><ListRows key={href(index+1)} label={deleted?'Deleted leads':'Leads'} page={index+1} size={data.size}
      head={<><BulkPickAll/><small className={s.zone}>Times in UTC</small></>}
      foot={<><Pagination label="Lead pages" page={index+1} size={data.size} total={data.total} href={href} sizeHref={n=>href(1,n)}/>
        <BulkBar actions={[deleted ? restoreAction(wid)
          : {label:'Delete',done:'moved to Deleted leads',run:changeLeadStates.bind(null,wid,false),
            confirm:'They leave the active lists and reports. You can restore them, with their history and follow-ups, from Deleted leads.'}]}/></>}>
      {data.rows.map(row=><RecoveryRow key={row.id} {...{wid,row}}/>)}
      {!data.rows.length && <div className={s.empty}>
        <h2>{term?'No matching leads':deleted?'No deleted leads':'No leads yet'}</h2>
        <p>{term?contacts && shortNumber(term) || 'Try a different search.':deleted?'Deleted inquiries will appear here for recovery.':'New inquiries will appear here.'}</p>
      </div>}
    </ListRows></TablePanel>
  </section></BulkRows>
}
