'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { Empty } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { Progress as ProgressBar } from '@/components/ui/progress'
import { saveTarget } from './actions'
import { currencies } from './deal-stages'
import { saved, useActionError } from './feedback'
import { filterQuery } from './filters'
import { pace, periodTitle, shiftPeriod, shortList, targetPeriods, type TargetPeriod } from './target-pace'
import s from './sales.module.css'

const measures:Record<string,string>={calls:'Calls',qualified:'Qualified leads',held:'Meetings held',handoffs:'Accepted handoffs',won:'Won deals',revenue:'Won value'}
type Target={
  id:string;owner:string|null;team:string|null;mine:boolean|null;manage:boolean;name:string;measure:string;amount:number;currency:string|null;actual:number
  /** Won deals in other currencies. They are never added up with this target. */
  other?:{currency:string;count:number}[]|null
  period:TargetPeriod;start:string;note:string|null
  /** The share of working days before today, and the working days from today on. */
  elapsed:number;left:number
}
export type TargetData={
  /** Null when the rows are all targets that run today. */
  period:TargetPeriod|null;start:string|null;zone:string;canManage:boolean;revenue:boolean
  /** Whether the viewer sets the own target. `people` and `groups` are the others and the teams they set one for. */
  own:boolean;people:{id:string;name:string}[];groups:string[];rows:Target[]
}
const number=new Intl.NumberFormat('en-GB',{maximumFractionDigits:1})
const periods=Object.entries(targetPeriods) as [TargetPeriod,string][]

function Progress({target,named,dated}:{target:Target;named?:boolean;dated?:boolean}) {
  const {share,expected,perDay,status}=pace(target)
  const unit=target.currency ? target.currency+' ' : ''
  const label=(named ? target.name+', ' : '')+measures[target.measure].toLowerCase()
  return <div className="grid gap-1.5">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
      <span className="font-medium"><bdi>{label[0].toUpperCase()+label.slice(1)}</bdi>{dated && <small className="ms-2 font-normal text-muted-foreground">{periodTitle(target.period,target.start)}</small>}</span>
      <span className="tabular-nums">{unit}{number.format(target.actual)} <span className="text-muted-foreground">of {number.format(target.amount)}</span></span>
    </div>
    <div className={s.target}><ProgressBar max={1} value={Math.min(share,1)} aria-label={label}/>
      {target.elapsed>0 && target.elapsed<1 && <span aria-hidden style={{insetInlineStart:target.elapsed*100+'%'}}/>}</div>
    <small className="text-muted-foreground"><strong className="font-semibold text-foreground">{status || 'Not started'}</strong>
      {status!=='Missed' && status!=='Reached' && <>{', '}{unit}{number.format(expected)} expected by today{perDay!=null && <>, {unit}{number.format(perDay)} needed per working day</>}</>}</small>
    {target.other?.map(({currency,count})=><small key={currency}>{count} won {count===1 ? 'deal' : 'deals'} in {currency} {count===1 ? 'is' : 'are'} not counted</small>)}
    {target.note && <p className="text-sm"><bdi>{target.note}</bdi></p>}
  </div>
}

/** Targets of several periods, each with its own dates. */
export function TargetList({rows}:{rows:Target[]}) {
  return <ul className="grid gap-4 border-t p-4">{rows.map(row=><li key={row.id}><Progress target={row} named={!row.mine} dated/></li>)}</ul>
}

// Today shows a person's own targets. Someone who leads a team sees those of the team and its people.
export function TargetProgress({wid,data,team}:{wid:string;data:TargetData;team:boolean}) {
  const rows=data.rows.filter(row=>team || row.mine)
  if (!rows.length && !(team && data.canManage)) return null
  return <section className="panel" aria-label="Targets">
    <header className="panel-header"><h2>{team ? 'Team targets' : 'My targets'}</h2>
      <Link className="quiet-link text-sm" href={'/w/'+wid+'/crm/targets'}>{rows.length ? 'View all' : 'Set targets'}</Link></header>
    {rows.length>0 && <TargetList rows={shortList(rows)}/>}
  </section>
}

/** One week, month or quarter. */
export function Targets({wid,data}:{wid:string;data:TargetData & {period:TargetPeriod;start:string}}) {
  const {period,start}=data
  const [pending,begin]=useTransition()
  const [error,setError]=useActionError()
  const [measure,setMeasure]=useState('calls')
  const href=(period:TargetPeriod,on?:string)=>'/w/'+wid+'/crm/targets'+filterQuery({period,on})
  function send(cmd:Parameters<typeof saveTarget>[1],notice:string) {
    setError()
    begin(async()=>{
      const failure=await saveTarget(wid,cmd).catch(()=>'Could not confirm the change. Refresh and try again.')
      if (failure) setError(failure)
      else saved(notice)
    })
  }
  const sections=[['My targets',data.rows.filter(r=>r.mine)],['Teams',data.rows.filter(r=>r.team)],['People',data.rows.filter(r=>r.owner && !r.mine)]] as const
  return <section className={s.desk} aria-busy={pending}>
    <div className="flex flex-wrap items-center gap-3">
      <nav className="segmented" aria-label="Length of the period">{periods.map(([id,label])=>
        <Link key={id} aria-current={id===period ? 'page' : undefined} href={href(id)}>{label}</Link>)}</nav>
      <nav className="flex items-center gap-2" aria-label="Period">
        <Button size="icon" variant="outline" aria-label={'Previous '+period} nativeButton={false} render={<Link href={href(period,shiftPeriod(period,start,-1))}/>}><ChevronLeft aria-hidden/></Button>
        <h2 className="min-w-40 text-center text-base font-semibold">{periodTitle(period,start)}</h2>
        <Button size="icon" variant="outline" aria-label={'Next '+period} nativeButton={false} render={<Link href={href(period,shiftPeriod(period,start,1))}/>}><ChevronRight aria-hidden/></Button>
      </nav>
    </div>
    {error && <p role="alert" className="action-error">{error}</p>}
    <div className={data.canManage ? s.split : undefined}>
      <div className="grid min-w-0 content-start gap-4">
        {data.rows.some(row=>row.elapsed>0 && row.elapsed<1) && <p className="text-sm text-muted-foreground">The line on each bar marks today, counted in working days.</p>}
        {sections.map(([heading,rows])=>rows.length>0 && <section key={heading} className="panel">
          <header className="panel-header"><h2>{heading}</h2></header>
          <ul className="grid">{rows.map(row=><li key={row.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-t p-4">
            <Progress target={row} named={!row.mine}/>
            {row.manage && <Button size="icon" variant="ghost" disabled={pending} aria-label={'Delete target '+row.name+' '+measures[row.measure]}
              onClick={()=>send({kind:'delete',id:row.id},'Target deleted.')}><X aria-hidden/></Button>}
          </li>)}</ul>
        </section>)}
        {!data.rows.length && <div className="panel"><Empty title={'No targets for this '+period}>
          {data.canManage ? 'Add a target for a person'+(data.groups.length ? ' or a team' : '')+' to follow progress here.' : 'Your manager can set targets for you or your team.'}</Empty></div>}
      </div>
      {data.canManage && <form className={'panel p-4 '+s.form} onSubmit={event=>{
        event.preventDefault()
        const form=new FormData(event.currentTarget)
        const text=(name:string)=>String(form.get(name) ?? '')
        const [kind,...id]=text('subject').split(':')
        send({kind:'save',period,on:start,measure,amount:text('amount'),currency:text('currency'),note:text('note'),[kind]:id.join(':')},'Target saved.')
      }}>
        <h2>Set a target for this {period}</h2>
        <FormSelect label="For" name="subject" options={[...data.groups.map(name=>({value:'team:'+name,label:name,detail:'Team'})),...data.people.map(person=>({value:'owner:'+person.id,label:person.name}))]}/>
        <FormSelect label="Measure" value={measure} onValueChange={setMeasure}
          options={Object.entries(measures).filter(([id])=>id!=='revenue' || data.revenue).map(([value,label])=>({value,label}))}/>
        <label className="field">Amount<Input name="amount" type="number" min={1} max={999999999999} step={1} required inputMode="numeric"/></label>
        {measure==='revenue' && <FormSelect label="Currency" name="currency" options={currencies}/>}
        <label className="field">Note (optional)<Input name="note" maxLength={500} placeholder="What to focus on"/></label>
        <p className="text-sm text-muted-foreground">Saving the same person or team and measure again replaces the amount and the note.
          {!data.own && ' Your own target comes from '+(data.groups.length ? 'an Owner or Admin.' : 'your manager, and so does the target of your team.')}</p>
        <Button type="submit" disabled={pending}>Save target</Button>
      </form>}
    </div>
  </section>
}
