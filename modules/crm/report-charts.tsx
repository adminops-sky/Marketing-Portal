'use client'

import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from 'recharts'
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart'
import { breakdowns, type Measure, type ReportData } from './report-data'
import { DailyActivity, reportSeries } from './trend'

const number=new Intl.NumberFormat('en-GB')
const compact=new Intl.NumberFormat('en-GB',{notation:'compact',maximumFractionDigits:1})
const shown=8

export function ReportTrend({data}:{data:ReportData}) {
  return <div><DailyActivity daily={data.trend} series={reportSeries} unit={data.unit} totals={false} empty="No results in this period."/></div>
}

export function BreakdownChart({data}:{data:ReportData}) {
  const values:{label:string}[]=data.agents ?? data.rows
  // Agents are credited for results. Inquiries have no personal credit.
  const options:[string,string][]=(Object.keys(reportSeries) as Measure[]).filter(key=>!data.agents || key!=='inquiries').map(key=>[key,reportSeries[key].label])
  if (data.agents) options.push(['held','Meetings'])
  const currencies=data.agents || !data.revenue ? [] : data.revenue.map(r=>r.currency)
  options.push(...currencies.map(code=>['value:'+code,'Value ('+code+')'] as [string,string]))
  const [choice,setChoice]=useState(options[0][0])
  const measure=options.some(([id])=>id===choice) ? choice : options[0][0]
  const amount=(row:{label:string})=>measure.startsWith('value:')
    ? (row as ReportData['rows'][number]).revenue.find(r=>r.currency===measure.slice(6))?.amount ?? 0
    : (row as unknown as Record<string,number>)[measure]
  const ranked=values.map(row=>({label:row.label,value:amount(row)})).filter(row=>row.value>0).sort((a,b)=>b.value-a.value)
  const rows=ranked.slice(0,shown)
  const label=options.find(([id])=>id===measure)![1]
  return <section className="panel min-w-0" aria-label={label+' by '+breakdowns[data.by].toLowerCase()}>
    <header className="panel-header flex-wrap"><div><h2>Top {data.by==='owner' ? 'agents' : breakdowns[data.by].toLowerCase()+'s'}</h2>
      {ranked.length>shown && <p>Showing {shown} of {number.format(ranked.length)}. The table lists the rest.</p>}</div>
      <select aria-label="Chart measure" value={measure} onChange={event=>setChoice(event.target.value)}>
        {options.map(([id,text])=><option key={id} value={id}>{text}</option>)}</select>
    </header>
    <div className="border-t p-4">
      {rows.length ? <ChartContainer config={{value:{label,color:'var(--primary)'}}} className="aspect-auto w-full"
        style={{height:rows.length*44+16}} aria-label={label+' by '+breakdowns[data.by].toLowerCase()}>
        <BarChart data={rows} layout="vertical" accessibilityLayer margin={{top:0,right:52,bottom:0,left:0}}>
          <CartesianGrid horizontal={false} stroke="var(--line)"/>
          <XAxis type="number" hide domain={[0,'dataMax']}/>
          <YAxis type="category" dataKey="label" width={108} tickLine={false} axisLine={false} interval={0}
            tickFormatter={(text:string)=>text.length>17 ? text.slice(0,16)+'…' : text}/>
          <ChartTooltip cursor={{fill:'var(--muted)'}} isAnimationActive={false} content={<ChartTooltipContent/>}/>
          <Bar dataKey="value" fill="var(--color-value)" maxBarSize={18} radius={[0,4,4,0]} isAnimationActive={false}>
            <LabelList dataKey="value" position="right" className="fill-foreground tabular-nums" formatter={value=>compact.format(Number(value))}/>
          </Bar>
        </BarChart>
      </ChartContainer> : <p className="text-sm text-muted-foreground" role="status">No results for this measure.</p>}
    </div>
  </section>
}
