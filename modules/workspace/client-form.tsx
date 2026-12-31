'use client'

import { useContext, useEffect, useId, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Pencil, Plus, SlidersHorizontal, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button, buttonVariants } from '@/components/ui/button'
import { DatePickerField } from '@/components/ui/date-picker'
import { FormSelect } from '@/components/ui/filter-select'
import { FormTouched } from '@/components/ui/form-touched'
import { SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { connectionLost } from '@/lib/connection-lost'
import { currencies } from '@/modules/crm/deal-stages'
import { saveClient, saveClientLimits } from './client-actions'
import { clientStatuses, limitRange, onlyChanged, savedAnswers, type ClientChange, type ClientContact, type ClientDetails, type ClientLimits } from './clients'
import { workspaceViewPath } from './navigation'
import { RecordActions, RecordField, RecordForm, RecordSheet, useLeave } from './record-sheet'
import type { AccountGroup } from './time-management'
import s from './clients.module.css'

type Named={id:string;name:string}
/** The choices for someone who manages all clients. */
export type ClientOptions={groups:AccountGroup[];managers:Named[]}
/** What a won deal fills in. `phone` is null when the number could not be opened. */
export type ClientStart={deal:string;lead:string;name:string;phone:string|null;currency:string|null}
// A new client sends no empty answers: someone who may not choose teams can still add one.
const empty:ClientChange={status:'active',manager:'',contractStart:'',contractEnd:'',notes:'',market:'',contacts:[],teams:[],fee:null}
type Send=(answers:ClientChange,seen:number|null,done:()=>void)=>void

const choices=(rows:Named[])=>rows.map(({id,name})=>({value:id,label:name}))
/** The saved one stays in the list when this person cannot see it there. */
const withSaved=(rows:Named[],saved?:Named|null)=>saved && !rows.some(({id})=>id===saved.id) ? [...rows,saved] : rows

function useSend(wid:string,client:string|null,saved:(id:string)=>void) {
  const [refused,setRefused]=useState<{error?:string;stale?:boolean}>({})
  const [pending,start]=useTransition()
  const send:Send=(answers,seen,done)=>start(async()=>{
    setRefused({})
    const result=await saveClient(wid,client,seen,answers).catch(error=>({id:undefined,error:connectionLost(error)}))
    if (!result.id) return setRefused(result)
    done()
    toast.success('Client saved.')
    saved(result.id)
  })
  return {refused,pending,send}
}

/** `market` is true for who has Market Intelligence. Nobody else sees that field. */
export function EditClient({wid,client,...options}:{wid:string;client:ClientDetails;market:boolean} & Partial<ClientOptions>) {
  const [open,setOpen]=useState(false)
  const close=()=>setOpen(false)
  const {refused,pending,send}=useSend(wid,client.id,close)
  return <>
    <Button size="lg" onClick={()=>setOpen(true)}><Pencil aria-hidden="true"/>Edit client</Button>
    <RecordSheet open={open} busy={pending} close={close} away={close}>
      <SheetHeader><SheetTitle>Edit client</SheetTitle><SheetDescription><bdi>{client.name}</bdi></SheetDescription></SheetHeader>
      <ClientForm {...{client,refused,send,close,...options}} teams={client.allTeams ?? []}/>
    </RecordSheet>
  </>
}

/** Open for as long as the address asks for it. `back` is the list without the form. */
export function NewClient({wid,back,start,...options}:{wid:string;back:string;market:boolean;start?:ClientStart;teams?:Named[]} & ClientOptions) {
  const router=useRouter()
  const [open,setOpen]=useState(true)
  // The address forgets the deal, so when the page draws itself again it does not open the phone number a second time.
  const [deal]=useState(start)
  useEffect(()=>{ if (start) window.history.replaceState(null,'','?new=1') },[start])
  const {refused,pending,send}=useSend(wid,null,id=>router.push(workspaceViewPath(wid,'accounts')+'?account='+id))
  const close=()=>{ setOpen(false);router.replace(back,{scroll:false}) }
  return <RecordSheet open={open} busy={pending} close={close}>
    <SheetHeader><SheetTitle>New client</SheetTitle>
      <SheetDescription>{deal ? <>From the won deal of <bdi>{deal.name}</bdi>. Check the details, then add the client.</> : 'Give the client a name now. The rest can follow later.'}</SheetDescription></SheetHeader>
    <ClientForm start={deal} {...{refused,send,close,...options}}/>
  </RecordSheet>
}

function ClientForm({client,start,market,groups,managers=[],teams,refused,send,close}:Partial<ClientOptions> & {
  client?:ClientDetails;start?:ClientStart;market:boolean;teams?:Named[];refused:{error?:string;stale?:boolean};send:Send;close:()=>void
}) {
  // The client as this person opened it. A newer one behind the form would make old answers look like a change.
  const [base]=useState(client)
  const [manager,setManager]=useState(base?.manager?.id ?? '')
  const [problem,setProblem]=useState('')
  const router=useRouter(), leave=useLeave()
  const all=!base || base.canManage
  const error=problem || refused.error
  function save({contacts,teams:chosen,amount,currency,...typed}:Record<string,string>,done:()=>void) {
    const late=typed.contractStart && typed.contractEnd && typed.contractEnd<typed.contractStart
    setProblem(late ? 'The contract cannot end before it starts.' : '')
    if (late) return
    const answers:ClientChange={...typed,contacts:JSON.parse(contacts),...(chosen && {teams:JSON.parse(chosen)}),
      ...(all && {fee:amount ? {amount,currency} : null}),...(start && {deal:start.deal})}
    const change=onlyChanged(answers,base ? savedAnswers(base) : empty)
    if (Object.keys(change).length) return send(change,base?.version ?? null,done)
    done()
    close()
  }
  return <RecordForm label={base ? 'Edit client' : 'New client'} save={save}>
    {all && groups && <>
      <RecordField label="Name" name="name" dir="auto" required maxLength={100} pattern=".*\S.*" autoComplete="off" defaultValue={base?.name ?? start?.name}/>
      <FormSelect label="Group" name="group" required defaultValue={base?.group ?? groups.find(({code})=>code==='ext')?.code ?? groups[0]?.code}
        options={choices(withSaved(groups.map(({code,name})=>({id:code,name})),base && {id:base.group,name:base.groupName}))}/>
    </>}
    <FormSelect label="Status" name="status" defaultValue={base?.status ?? 'active'} options={Object.entries(clientStatuses).map(([value,label])=>({value,label}))}/>
    {all && <>
      <FormSelect label="Account manager" name="manager" value={manager} onValueChange={setManager}
        options={[{value:'',label:'Nobody yet'},...choices(withSaved(managers,base?.manager))]}/>
      {base?.manager && manager!==base.manager.id && <p role="status" className="text-sm">The old account manager stays assigned. Remove them under Assigned people.</p>}
      {teams ? <Teams all={teams} saved={base?.teams ?? []}/> : <p className="text-sm">You can choose the teams after you add the client.</p>}
    </>}
    <div className={s.pair}>
      <DatePickerField label="Contract start" name="contractStart" defaultValue={base?.contractStart ?? undefined}/>
      <DatePickerField label="Contract end" name="contractEnd" defaultValue={base?.contractEnd ?? undefined}/>
    </div>
    {all && <div className={s.pair}>
      <RecordField label="Monthly fee" name="amount" type="number" inputMode="decimal" min="0" max="99999999999999" step="0.01" defaultValue={base?.fee?.amount}/>
      <FormSelect label="Currency" name="currency" defaultValue={base?.fee?.currency ?? start?.currency ?? 'EGP'}
        options={choices(withSaved(currencies.map(({value})=>({id:value,name:value})),base?.fee && {id:base.fee.currency,name:base.fee.currency}))}/>
    </div>}
    <Contacts saved={base?.contacts ?? (start ? [{name:start.name,job:'',email:'',phone:start.phone ?? ''}] : [])}
      hint={start?.phone===null ? 'The phone number of this lead could not be opened. Add it by hand.' : undefined}/>
    <RecordField label="Notes" name="notes" multiline dir="auto" maxLength={3000} defaultValue={base?.notes} hint="Everyone who works for this client can read them."/>
    {market && <RecordField label="Market" name="market" multiline dir="auto" maxLength={1000} defaultValue={base?.market ?? undefined} hint="What this client sells, to whom and where. AI reads it when it sorts posts."/>}
    {error && <p role="alert" className="action-error">{error}</p>}
    <RecordActions submit={base ? 'Save client' : 'Add client'} cancel={close}>
      {/* A full load: the router still holds this address for the page behind the form, so it would show that one again. */}
      {refused.stale && (start ? <a className={buttonVariants({variant:'outline'})} href={'?deal='+start.deal+'&lead='+start.lead}>Open the client</a>
        : <Button type="button" variant="outline" onClick={()=>leave(()=>{ close();router.refresh() })}>Reload</Button>)}
    </RecordActions>
  </RecordForm>
}

function Teams({all,saved}:{all:Named[];saved:ClientDetails['teams']}) {
  const [chosen,setChosen]=useState(()=>saved.map(({id})=>id))
  const [target,setTarget]=useState(saved.find(team=>team.leads)?.id ?? '')
  const hint=useId()
  const picked=all.filter(({id})=>chosen.includes(id))
  const leads=chosen.includes(target) ? target : ''
  return <>
    <input type="hidden" name="teams" value={JSON.stringify(picked.map(({id})=>({id,leads:id===leads})))}/>
    <fieldset className={s.group}><legend>Teams</legend>
      {all.length ? <div className={s.checks}>{all.map(({id,name})=><label key={id}><input type="checkbox" checked={chosen.includes(id)}
        onChange={event=>setChosen(event.target.checked ? [...chosen,id] : chosen.filter(item=>item!==id))}/><bdi>{name}</bdi></label>)}</div>
        : <small>This workspace has no teams yet.</small>}
    </fieldset>
    {picked.length>0 && <div className={s.group}>
      <FormSelect label="Gets new leads" value={leads} onValueChange={setTarget} aria-describedby={hint} options={[{value:'',label:'Default team'},...choices(picked)]}/>
      <small id={hint}>Choose a team with sales agents. Otherwise its leads wait in Needs review.</small>
    </div>}
  </>
}

const fields=[['name','Name'],['job','Job'],['email','Email'],['phone','Phone']] as const

function Contacts({saved,hint}:{saved:ClientContact[];hint?:string}) {
  const touched=useContext(FormTouched)
  const [rows,setRows]=useState(()=>saved.map((contact,key)=>({key,contact})))
  const next=useRef(saved.length), add=useRef<HTMLButtonElement>(null)
  return <fieldset className={s.group}><legend>Contact people</legend>
    <input type="hidden" name="contacts" value={JSON.stringify(rows.map(({contact:{name,job,email,phone}})=>({name,job,email,phone})))}/>
    {hint && <small>{hint}</small>}
    {rows.map(({key,contact},index)=><div key={key} role="group" aria-label={'Contact person '+(index+1)} className={s.contact}>
      <div className={s.pair}>{fields.map(([field,label])=><RecordField key={field} label={label} value={contact[field]} autoComplete="off"
        autoFocus={field==='name' && key>=saved.length} required={field==='name'} dir={field==='email' || field==='phone' ? 'ltr' : 'auto'}
        type={field==='email' ? 'email' : field==='phone' ? 'tel' : 'text'} placeholder={field==='phone' ? '+20…' : undefined}
        maxLength={{name:150,job:100,email:254,phone:24}[field]}
        onChange={event=>setRows(rows.map(row=>row.key===key ? {key,contact:{...contact,[field]:event.target.value}} : row))}/>)}</div>
      <Button type="button" variant="ghost" aria-label={'Remove '+(contact.name || 'contact person '+(index+1))}
        onClick={()=>{ touched();setRows(rows.filter(row=>row.key!==key));add.current?.focus() }}><Trash2 aria-hidden="true"/>Remove</Button>
    </div>)}
    <Button ref={add} type="button" variant="outline" disabled={rows.length>=20}
      onClick={()=>{ touched();setRows([...rows,{key:next.current++,contact:{name:'',job:'',email:'',phone:''}}]) }}><Plus aria-hidden="true"/>Add contact person</Button>
  </fieldset>
}

const limitFields:[keyof ClientLimits,string,string][]=[
  ['lateDays','Days a task can be late','A client is on watch with any late task. After this many days it is at risk.'],
  ['contractDays','Days before the contract ends','From this day on the client is at risk.'],
  ['leadsDrop','Drop in new leads, in percent','The last 30 days next to the 30 days before. A drop of this size or more puts the client at risk.'],
  ['leadsMin','Leads needed to measure a drop','With fewer leads in the 30 days before, the drop does not count.'],
  ['quietDays','Days without finished work','After this many days the client is on watch.'],
  ['complaintDays','Days until a complaint must be reviewed','Any complaint puts a client on watch. After this many days without a review it is at risk.'],
]

export function HealthLimits({wid,limits}:{wid:string;limits:ClientLimits}) {
  const [open,setOpen]=useState(false)
  const [error,setError]=useState('')
  const [pending,start]=useTransition()
  const close=()=>setOpen(false)
  return <>
    <Button size="lg" variant="outline" onClick={()=>{ setError('');setOpen(true) }}><SlidersHorizontal aria-hidden="true"/>Health limits</Button>
    <RecordSheet open={open} busy={pending} close={close} away={close}>
      <SheetHeader><SheetTitle>Health limits</SheetTitle><SheetDescription>When a client in this workspace needs attention.</SheetDescription></SheetHeader>
      <RecordForm label="Health limits" save={(data,done)=>start(async()=>{
        const refused=await saveClientLimits(wid,Object.fromEntries(limitFields.map(([key])=>[key,Number(data[key])])) as ClientLimits).catch(connectionLost)
        setError(refused)
        if (refused) return
        done()
        close()
        toast.success('Health limits saved.')
      })}>
        {limitFields.map(([key,label,hint])=><RecordField key={key} name={key} label={label} hint={hint} type="number" inputMode="numeric" step="1" required
          min={limitRange[key][0]} max={limitRange[key][1]} defaultValue={limits[key]}/>)}
        {error && <p role="alert" className="action-error">{error}</p>}
        <RecordActions submit="Save limits" cancel={close}/>
      </RecordForm>
    </RecordSheet>
  </>
}
