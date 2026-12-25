'use client'

import { useState, useTransition } from 'react'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import { Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DatePickerField } from '@/components/ui/date-picker'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { saved, useActionError } from './feedback'
import { describeRange, filterQuery, periods, type Filter } from './filters'
import { breakdowns, downloadCsv, reportCsv, reportTable, type ReportData } from './report-data'
import { ReportTotals } from './report-totals'
import s from './sales.module.css'

const ReportTrend=dynamic(()=>import('./report-charts').then(m=>m.ReportTrend))
const BreakdownChart=dynamic(()=>import('./report-charts').then(m=>m.BreakdownChart))
const number=new Intl.NumberFormat('en-GB')

export function ReportView({data,filter,path,download}:{
  data:ReportData; filter:Filter; path:string; download:()=>Promise<ReportData|null>
}) {
  const router=useRouter()
  const [pending,start]=useTransition()
  const [error,setError]=useActionError()
  const [custom,setCustom]=useState(!!filter.period?.includes('..'))
  const [from,to]=custom && filter.period?.includes('..') ? filter.period.split('..') : []
  const go=(next:Filter)=>start(()=>router.push(path+filterQuery({...filter,...next}),{scroll:false}))
  const pick=(key:keyof Filter,label:string,value:string|undefined,options:[string,string][],every?:string)=>
    <label>{label}<select value={value ?? ''} disabled={pending} onChange={event=>go({[key]:event.target.value})}>
      {every && <option value="">{every}</option>}{options.map(([id,text])=><option key={id} value={id}>{text}</option>)}</select></label>
  const {headers,rows}=reportTable(data)
  const period=filter.period==='all' ? 'All time' : describeRange(filter.period ?? 'last30')
  const pipeline=data.pipelines.find(p=>p.id===filter.pipeline)?.name

  function save() {
    setError()
    start(async()=>{
      const next=await download().catch(()=>null)
      if (!next?.canExport) return setError('Could not prepare this report. Check your access and try again.')
      downloadCsv('sales-'+next.by+'.csv',reportCsv(next,[period,filter.team,filter.source,pipeline].filter(Boolean).join(' · ')))
      saved('Sales report prepared.')
    })
  }

  return <section className={s.desk} aria-busy={pending}>
    <div className={s.report}>
      <label>Period<select value={custom ? 'custom' : filter.period} disabled={pending} onChange={event=>{
        const value=event.target.value
        setCustom(value==='custom')
        if (value!=='custom') go({period:value})
      }}>
        {Object.entries(periods).filter(([id])=>id!=='next7').map(([id,label])=><option key={id} value={id}>{label}</option>)}
        <option value="all">All time</option><option value="custom">Choose dates…</option>
      </select></label>
      {pick('by','Break down by',data.by,Object.entries(breakdowns))}
      {data.teams.length>1 && pick('team','Group',filter.team,data.teams.map(t=>[t,t]),'All groups')}
      {pick('source','Source',filter.source,data.sources.map(v=>[v,v]),'All sources')}
      {data.pipelines.length>1 && pick('pipeline','Pipeline',filter.pipeline,data.pipelines.map(p=>[p.id,p.name]),'All pipelines')}
      {data.canExport && <Button variant="outline" disabled={pending} onClick={save}><Download aria-hidden/>Export CSV</Button>}
    </div>
    {custom && <form className={s.report} onSubmit={event=>{
      event.preventDefault()
      const form=new FormData(event.currentTarget)
      go({period:form.get('from')+'..'+form.get('to')})
    }}>
      <DatePickerField label="From" name="from" defaultValue={from} required/>
      <DatePickerField label="To" name="to" defaultValue={to} required/>
      <Button type="submit" disabled={pending}>Show dates</Button>
    </form>}
    {error && <p role="alert">{error}</p>}
    <p className="text-sm text-muted-foreground" role="status">{pending ? 'Updating…' :
      (data.from && data.to ? describeRange(data.from+'..'+data.to) : period)+' · '+data.zone+' · Each result counts on the date it happened'}</p>
    <ReportTotals data={data}/>
    <div className={s.split}>
      <section className="panel min-w-0"><header className="panel-header"><h2>Results over time</h2></header>
        <ReportTrend data={data}/></section>
      <BreakdownChart key={data.by} data={data}/>
    </div>
    <section className="panel min-w-0">
      <header className="panel-header"><div><h2>Results by {breakdowns[data.by].toLowerCase()}</h2>
        {data.agents && <p>Credit stays with the person who completed each step. Open and overdue counts are current. Response times use working minutes from assignment.</p>}</div></header>
      {rows.length ? <div className="border-t" role="region" aria-label="Report table" tabIndex={0}>
        <Table className="text-sm tabular-nums" aria-label={'Results by '+breakdowns[data.by].toLowerCase()}>
          <TableHeader><TableRow>{headers.map(h=><TableHead key={h} scope="col" className="px-4 text-end text-xs text-muted-foreground first:text-start">{h}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{rows.map((row,i)=><TableRow key={i}>{row.map((value,j)=>j
            ? <TableCell key={j} className="px-4 py-3 text-end">{typeof value==='number' ? number.format(value) : value}</TableCell>
            : <th key={j} scope="row" className="min-w-32 px-4 py-3 text-start font-medium"><bdi>{value}</bdi></th>)}</TableRow>)}</TableBody>
        </Table>
      </div> : <p className="border-t p-4 text-sm text-muted-foreground">No results for these filters.</p>}
    </section>
    <section className="panel min-w-0"><header className="panel-header"><div><h2>Meetings</h2><p>By appointment date.</p></div></header>
      <dl className={s.kpis+' border-t p-4'}>
        {([['Held',data.meetings.held],['Scheduled',data.meetings.scheduled],['Confirm attendance',data.meetings.unconfirmed],
          ['Missing feedback',data.meetings.missing],['No-show',data.meetings.noShow],['Cancelled',data.meetings.cancelled]] as const).map(([label,value])=>
          <div key={label}><dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="font-heading text-xl font-semibold tabular-nums">{number.format(value)}</dd></div>)}
      </dl>
    </section>
  </section>
}
