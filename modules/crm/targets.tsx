'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { saveTarget } from './actions'
import { saved, useActionError } from './feedback'
import s from './sales.module.css'

const measures:Record<string,string>={qualified:'Qualified leads',held:'Meetings held',handoffs:'Accepted handoffs',won:'Won deals',revenue:'Won value'}
type Target={id:string;owner:string|null;team:string|null;mine:boolean|null;name:string;measure:string;amount:number;currency:string|null;actual:number}
export type TargetData={
  month:string;zone:string;canManage:boolean;revenue:boolean;elapsed:number
  people:{id:string;name:string}[];groups:string[];rows:Target[]
}
const number=new Intl.NumberFormat('en-GB',{maximumFractionDigits:1})
const monthName=new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'})
const title=(month:string)=>monthName.format(new Date(month+'-01'))

function Progress({target,elapsed,named}:{target:Target;elapsed:number;named?:boolean}) {
  const share=target.actual/target.amount
  const unit=target.currency ? target.currency+' ' : ''
  const label=(named ? target.name+' · ' : '')+measures[target.measure]
  return <div className="grid gap-1.5">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
      <span className="font-medium"><bdi>{label}</bdi></span>
      <span className="tabular-nums">{unit}{number.format(target.actual)} <span className="text-muted-foreground">of {number.format(target.amount)}</span></span>
    </div>
    <div className={s.target}><progress max={1} value={Math.min(share,1)} aria-label={label}/>
      {elapsed>0 && elapsed<1 && <span aria-hidden style={{insetInlineStart:elapsed*100+'%'}}/>}</div>
    <small className="text-muted-foreground">{Math.floor(share*100)}%{share>=1 ? ' · Reached' : elapsed>=1 ? ' · Missed' : elapsed>0 ? share>=elapsed ? ' · On pace' : ' · Behind pace' : ''}</small>
  </div>
}

// Today shows personal targets. Team Today shows groups first, then people.
export function TargetProgress({wid,data,team}:{wid:string;data:TargetData;team:boolean}) {
  const rows=data.rows.filter(row=>team || row.mine)
  if (!rows.length && !(team && data.canManage)) return null
  return <section className="panel" aria-label="Targets">
    <header className="panel-header"><div><h2>{team ? 'Team targets' : 'My targets'}</h2>
      <p>{title(data.month)} · {Math.round(data.elapsed*100)}% of the month has passed</p></div>
      <Link className="quiet-link text-sm" href={'/w/'+wid+'/crm/targets'}>{rows.length ? 'View all' : 'Set targets'}</Link></header>
    {rows.length>0 && <div className="grid gap-4 border-t p-4">{rows.slice(0,5).map(row=><Progress key={row.id} target={row} elapsed={data.elapsed} named={team}/>)}</div>}
  </section>
}

export function Targets({wid,data}:{wid:string;data:TargetData}) {
  const [pending,start]=useTransition()
  const [error,setError]=useActionError()
  const [measure,setMeasure]=useState('won')
  const path='/w/'+wid+'/crm/targets?month='
  const shift=(by:number)=>{
    const [year,month]=data.month.split('-').map(Number)
    return new Date(Date.UTC(year,month-1+by,1)).toISOString().slice(0,7)
  }
  function send(cmd:Parameters<typeof saveTarget>[1],notice:string) {
    setError()
    start(async()=>{
      const failure=await saveTarget(wid,cmd).catch(()=>'Could not confirm the change. Refresh and try again.')
      if (failure) setError(failure)
      else saved(notice)
    })
  }
  const sections=[['My targets',data.rows.filter(r=>r.mine)],['Groups',data.rows.filter(r=>r.team)],['People',data.rows.filter(r=>r.owner && !r.mine)]] as const
  return <section className={s.desk} aria-busy={pending}>
    <nav className="flex items-center gap-2" aria-label="Target month">
      <Button size="icon" variant="outline" aria-label="Previous month" nativeButton={false} render={<Link href={path+shift(-1)}/>}><ChevronLeft aria-hidden/></Button>
      <h2 className="min-w-40 text-center text-base font-semibold">{title(data.month)}</h2>
      <Button size="icon" variant="outline" aria-label="Next month" nativeButton={false} render={<Link href={path+shift(1)}/>}><ChevronRight aria-hidden/></Button>
    </nav>
    {error && <p role="alert">{error}</p>}
    <div className={data.canManage ? s.split : undefined}>
      <div className="grid min-w-0 content-start gap-4">
        {data.rows.length>0 && data.elapsed>0 && data.elapsed<1 && <p className="text-sm text-muted-foreground">The line on each bar marks today, {Math.round(data.elapsed*100)}% through the month.</p>}
        {sections.map(([heading,rows])=>rows.length>0 && <section key={heading} className="panel">
          <header className="panel-header"><h2>{heading}</h2></header>
          <ul className="grid">{rows.map(row=><li key={row.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-t p-4">
            <Progress target={row} elapsed={data.elapsed} named={!row.mine}/>
            {data.canManage && <Button size="icon" variant="ghost" disabled={pending} aria-label={'Delete target '+row.name+' '+measures[row.measure]}
              onClick={()=>send({kind:'delete',id:row.id},'Target deleted.')}><X aria-hidden/></Button>}
          </li>)}</ul>
        </section>)}
        {!data.rows.length && <div className={s.list+' '+s.empty}><h2>No targets for this month</h2>
          <p>{data.canManage ? 'Add a target for a person or a group to follow progress here.' : 'Your manager can set targets for you or your group.'}</p></div>}
      </div>
      {data.canManage && <form className={'panel p-4 '+s.form} onSubmit={event=>{
        event.preventDefault()
        const form=new FormData(event.currentTarget)
        const [kind,...id]=String(form.get('subject')).split(':')
        send({kind:'save',month:data.month,measure,amount:String(form.get('amount')),currency:String(form.get('currency') ?? ''),
          [kind]:id.join(':')},'Target saved.')
      }}>
        <h2>Set a target</h2>
        <label>For<select name="subject" required>
          <optgroup label="Groups">{data.groups.map(g=><option key={g} value={'team:'+g}>{g}</option>)}</optgroup>
          <optgroup label="People">{data.people.map(p=><option key={p.id} value={'owner:'+p.id}>{p.name}</option>)}</optgroup>
        </select></label>
        <label>Measure<select value={measure} onChange={event=>setMeasure(event.target.value)}>
          {Object.entries(measures).filter(([id])=>id!=='revenue' || data.revenue).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
        <label>Amount<input name="amount" type="number" min={1} max={999999999999} step={1} required inputMode="numeric"/></label>
        {measure==='revenue' && <label>Currency<input name="currency" required pattern="[A-Z]{3}" maxLength={3} defaultValue="EGP"/></label>}
        <p className="text-sm text-muted-foreground">Saving the same person or group and measure again replaces the amount.</p>
        <Button type="submit" disabled={pending}>Save target</Button>
      </form>}
    </div>
  </section>
}
