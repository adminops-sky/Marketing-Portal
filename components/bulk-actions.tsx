'use client'

import { createContext, use, useEffect, useRef, useState, useTransition, type ReactNode } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { toast } from 'sonner'
import type { BulkResult, BulkRow } from '@/lib/bulk'
import { connectionLost } from '@/lib/connection-lost'
import { ConfirmAction } from '@/modules/workspace/record-controls'
import { Button, buttonVariants } from './ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu'
import s from './bulk-actions.module.css'

export type BulkAction={
  label:string
  /** Ends the message that follows, as in "3 tasks deleted." */
  done:string
  run:(rows:BulkRow[],value:string)=>Promise<BulkResult>
  /** The choice this action needs, such as a person or a status. */
  options?:{value:string;label:string}[]
  /** Asks first, lists the records and says what will happen to them. */
  confirm?:string
}
type Bulk={
  noun:string;rows:BulkRow[];selected:BulkRow[];pick:(ids:string[],on:boolean)=>void;pending:boolean;error:string
  /** Changes the selection, or `rows`, and says how it went. Only the refused records stay selected. */
  change:(run:(rows:BulkRow[])=>Promise<BulkResult>,done:string,options?:{rows?:BulkRow[];close?:()=>void})=>void
}

const Context=createContext<Bulk>({noun:'',rows:[],selected:[],pick(){},pending:false,error:'',change(){}})
export const useBulk=()=>use(Context)

export const countOf=(n:number,noun:string)=>n+' '+(n===1 ? noun : noun.endsWith('y') ? noun.slice(0,-1)+'ies' : noun+'s')

/** Holds the selection for one page of records. `rows` are the ones this person may change. */
export function BulkRows({noun,rows,children}:{noun:string;rows:BulkRow[];children:ReactNode}) {
  const [picked,setPicked]=useState<string[]>([])
  const [error,setError]=useState('')
  const [pending,start]=useTransition()
  const selected=rows.filter(row=>picked.includes(row.id))
  function pick(ids:string[],on:boolean) {
    setError('')
    setPicked(old=>[...old.filter(id=>!ids.includes(id)),...(on ? ids : [])])
  }
  const change:Bulk['change']=(run,done,{rows=selected,close}={})=>start(async()=>{
    setError('')
    const result=await run(rows).catch(error=>{ setError(connectionLost(error)+' Refresh to see what changed.') })
    if (!result) return
    const saved=rows.filter(row=>!result.failed.includes(row.id))
    if (saved.length) toast.success(countOf(saved.length,noun)+' '+done+'.')
    pick(saved.map(row=>row.id),false)
    if (result.failed.length) setError(countOf(result.failed.length,noun)+(result.unconfirmed ? ' not confirmed. ' : ' not changed. ')+(result.error ?? ''))
    else close?.()
  })
  return <Context value={{noun,rows,selected,pick,pending,error,change}}>{children}</Context>
}

/** Nothing for a record this person cannot change. */
export function BulkPick({id}:{id:string}) {
  const {rows,selected,pick}=useBulk()
  const row=rows.find(item=>item.id===id)
  return row && <input type="checkbox" className={s.pick} aria-label={'Select '+row.name} checked={selected.includes(row)}
    onChange={event=>pick([id],event.target.checked)}/>
}

/** In the heading of a table the words are for screen readers only. */
export function BulkPickAll({label='Select this page'}:{label?:string}) {
  const {rows,selected,pick}=useBulk()
  if (!rows.length) return null
  return <label className={s.all}><input type="checkbox" className={s.pick} checked={selected.length===rows.length}
    ref={input=>{ if (input) input.indeterminate=selected.length>0 && selected.length<rows.length }}
    onChange={event=>pick(rows.map(row=>row.id),event.target.checked)}/><span>{label}</span></label>
}

/** Appears with the first selected record. `children` are controls that need more than a choice or a confirmation. */
export function BulkBar({actions=[],children}:{actions?:BulkAction[];children?:ReactNode}) {
  const {noun,selected,pick,pending,error,change}=useBulk()
  const status=useRef<HTMLElement>(null), any=selected.length>0, had=useRef(any)
  useEffect(()=>{
    // The buttons leave with the selection, so a keyboard user would otherwise start again at the top of the page.
    if (had.current && !any && document.activeElement===document.body) status.current?.focus({preventScroll:true})
    had.current=any
  },[any])
  return <div role="group" aria-label={'Selected '+countOf(2,noun).slice(2)} aria-busy={pending} className={any || error ? s.bar : 'sr-only'}>
    <strong ref={status} role="status" tabIndex={-1}>{pending ? 'Saving…' : any && countOf(selected.length,noun)+' selected'}</strong>
    {any && <>
      <Button type="button" variant="ghost" size="lg" disabled={pending} onClick={()=>pick(selected.map(row=>row.id),false)}><X aria-hidden="true"/>Clear</Button>
      {children}
      {actions.map(({label,done,run,options,confirm})=>options
        ? <DropdownMenu key={label}>
          <DropdownMenuTrigger disabled={pending} className={buttonVariants({variant:'outline',size:'lg'})}>{label}<ChevronDown aria-hidden="true"/></DropdownMenuTrigger>
          <DropdownMenuContent className={s.menu} side="top" align="start">{options.map(option=>
            <DropdownMenuItem key={option.value} className="menu-item" onClick={()=>change(rows=>run(rows,option.value),done)}><bdi>{option.label}</bdi></DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
        : confirm ? <ConfirmAction key={label} label={label} title={label+' '+countOf(selected.length,noun)} disabled={pending} onConfirm={()=>change(rows=>run(rows,''),done)}
          description={<>{confirm}<span className={s.names}>{selected.map(row=><bdi key={row.id}>{row.name}</bdi>)}</span></>}/>
        : <Button key={label} type="button" variant="outline" size="lg" disabled={pending} onClick={()=>change(rows=>run(rows,''),done)}>{label}</Button>)}
    </>}
    {/* Also when the refused record left the list, and the selection with it. */}
    {error && <p role="alert">{error}</p>}
  </div>
}
