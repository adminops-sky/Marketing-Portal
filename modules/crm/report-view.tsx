'use client'

import { useState, useTransition } from 'react'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Download, Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DatePickerField } from '@/components/ui/date-picker'
import { FixedTable } from '@/components/data-table'
import { saved, useActionError } from './feedback'
import { describeRange, filterQuery, periods, type Filter } from './filters'
import { breakdowns, downloadCsv, reportCsv, workCells, workHeaders, type ReportData } from './report-data'
import { DealsPanel, listLink, ResultsTable, SpeedPanel, StepsPanel, type Lists } from './report-parts'
import { ReportTotals } from './report-totals'
import { TargetList, type TargetData } from './targets'
import r from './report.module.css'
import s from './sales.module.css'

const ReportTrend=dynamic(()=>import('./report-charts').then(m=>m.ReportTrend))
const BreakdownChart=dynamic(()=>import('./report-charts').then(m=>m.BreakdownChart))
const number=new Intl.NumberFormat('en-GB')

export function ReportView({data,targets,filter,lists,path,download}:{
  data:ReportData; targets?:TargetData; filter:Filter; lists:Lists; path:string; download:()=>Promise<ReportData|string|null>
}) {
  const link=listLink(lists,filter)
  const router=useRouter()
  const [pending,start]=useTransition()
  const [error,setError]=useActionError()
  const [custom,setCustom]=useState(!!filter.period?.includes('..'))
  const [from,to]=custom && filter.period?.includes('..') ? filter.period.split('..') : []
  const go=(next:Filter)=>start(()=>router.push(path+filterQuery({...filter,...next}),{scroll:false}))
  const pick=(key:keyof Filter,label:string,value:string|undefined,options:[string,string][],every?:string)=>
    <label>{label}<select value={value ?? ''} disabled={pending} onChange={event=>go({[key]:event.target.value})}>
      {every && <option value="">{every}</option>}{options.map(([id,text])=><option key={id} value={id}>{text}</option>)}</select></label>
  const period=filter.period==='all' ? 'All time' : describeRange(filter.period ?? 'last30')
  const pipeline=data.pipelines.find(p=>p.id===filter.pipeline)?.name

  function save() {
    setError()
    start(async()=>{
      const next=await download().catch(()=>null)
      if (typeof next==='string') return setError(next)
      if (!next?.canExport) return setError('Could not prepare this report. Check your access and try again.')
      downloadCsv('sales-'+next.by+'.csv',reportCsv(next,[period,filter.team,filter.source,pipeline].filter(Boolean).join(' · ')))
      saved('Sales report prepared.')
    })
  }

  return <section className={s.desk+' '+r.page} aria-busy={pending}>
    <div className={s.report+' '+r.tools}>
      <label>Period<select value={custom ? 'custom' : filter.period} disabled={pending} onChange={event=>{
        const value=event.target.value
        setCustom(value==='custom')
        if (value!=='custom') go({period:value})
      }}>
        {Object.entries(periods).filter(([id])=>id!=='next7').map(([id,label])=><option key={id} value={id}>{label}</option>)}
        <option value="all">All time</option><option value="custom">Choose dates…</option>
      </select></label>
      {pick('by','Break down by',data.by,Object.entries(breakdowns))}
      {data.teams.length>1 && pick('team','Team',filter.team,data.teams.map(t=>[t,t]),'All teams')}
      {pick('source','Source',filter.source,data.sources.map(v=>[v,v]),'All sources')}
      {data.pipelines.length>1 && pick('pipeline','Pipeline',filter.pipeline,data.pipelines.map(p=>[p.id,p.name]),'All pipelines')}
      {data.canExport && <Button variant="outline" disabled={pending} onClick={save}><Download aria-hidden/>Export CSV</Button>}
      <Button variant="outline" onClick={()=>window.print()}><Printer aria-hidden/>Save as PDF</Button>
    </div>
    {custom && <form className={s.report+' '+r.tools} onSubmit={event=>{
      event.preventDefault()
      const form=new FormData(event.currentTarget)
      go({period:form.get('from')+'..'+form.get('to')})
    }}>
      <DatePickerField label="From" name="from" defaultValue={from} required/>
      <DatePickerField label="To" name="to" defaultValue={to} required/>
      <Button type="submit" disabled={pending}>Show dates</Button>
    </form>}
    {error && <p role="alert" className="action-error">{error}</p>}
    <p className="text-sm text-muted-foreground" role="status">{pending ? 'Updating…' :
      (data.from && data.to ? describeRange(data.from+'..'+data.to) : period)+'. Each result counts on the date it happened, in '+data.zone+' time.'}</p>
    <ReportTotals data={data} link={link}/>
    <div className={s.split}>
      <section className="panel min-w-0"><header className="panel-header"><h2>Results over time</h2></header>
        <ReportTrend data={data}/></section>
      <StepsPanel {...{data,link}}/>
    </div>
    <div className={r.pair}>
      <div className="grid min-w-0 content-start gap-4">
        <SpeedPanel speed={data.speed}/>
        <section className="panel min-w-0"><header className="panel-header"><div><h2>Meetings</h2><p>By appointment date.</p></div></header>
          <dl className={s.kpis+' border-t p-4'}>
            {([['Held',data.meetings.held],['Scheduled',data.meetings.scheduled],['Confirm attendance',data.meetings.unconfirmed],
              ['Missing feedback',data.meetings.missing],['No-show',data.meetings.noShow],['Cancelled',data.meetings.cancelled]] as const).map(([label,value])=>
              <div key={label}><dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="font-heading text-xl font-semibold tabular-nums">{number.format(value)}</dd></div>)}
          </dl>
        </section>
      </div>
      <DealsPanel {...{data,link}}/>
    </div>
    <section className="panel min-w-0">
      <header className="panel-header"><div><h2>Work by {data.work.by}</h2>
        <p>Credit stays with the {data.work.by==='person' ? 'person who completed each step' : 'team that has the lead now'}. Open leads and late follow-ups are the ones right now.</p></div></header>
      {data.work.rows.length ? <FixedTable label={'Work by '+data.work.by}>
        <thead><tr><th scope="col">{data.work.by==='person' ? 'Person' : 'Team'}</th>{workHeaders.map(h=><th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>{data.work.rows.map(row=><tr key={row.id ?? row.label}><th scope="row"><bdi>{row.label}</bdi></th>
          {workCells(row).map((cell,i)=><td key={workHeaders[i]}>{workHeaders[i]==='Late follow-ups' && row.id && row.overdue && lists.leads
            ? <Link prefetch={false} className={r.count} href={lists.root+'/crm/today'+filterQuery({view:'late',owner:row.id,team:filter.team,source:filter.source,pipeline:filter.pipeline})}>{cell}</Link>
            : typeof cell==='number' ? number.format(cell) : cell}</td>)}</tr>)}</tbody>
      </FixedTable> : <p className="border-t p-4 text-sm text-muted-foreground">No work for these filters.</p>}
    </section>
    <div className={s.split}>
      <ResultsTable data={data}/>
      <BreakdownChart key={data.by} data={data}/>
    </div>
    {!!targets?.rows.length && <section className="panel min-w-0">
      <header className="panel-header"><div><h2>Targets running now</h2><p>They do not follow the filters above.</p></div></header><TargetList rows={targets.rows}/>
    </section>}
  </section>
}
