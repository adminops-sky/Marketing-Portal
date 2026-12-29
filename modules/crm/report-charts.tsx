'use client'

import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from 'recharts'
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart'
import { FormSelect } from '@/components/ui/filter-select'
import { breakdowns, type Measure, type ReportData } from './report-data'
import { DailyActivity, reportSeries } from './trend'

const number=new Intl.NumberFormat('en-GB')
const compact=new Intl.NumberFormat('en-GB',{notation:'compact',maximumFractionDigits:1})
const shown=8

export function ReportTrend({data,only}:{data:Pick<ReportData,'trend'|'unit'>;only?:Measure[]}) {
  const series=only ? Object.fromEntries(only.map(key=>[key,reportSeries[key]])) : reportSeries
  return <div><DailyActivity daily={data.trend} series={series} unit={data.unit} totals={false} empty="No results in this period."/></div>
}

export function BreakdownChart({data}:{data:ReportData}) {
  const options:[string,string][]=(Object.keys(reportSeries) as Measure[]).map(key=>[key,reportSeries[key].label])
  const currencies=data.revenue?.map(r=>r.currency) ?? []
  options.push(...currencies.map(code=>['value:'+code,'Value ('+code+')'] as [string,string]))
  const [choice,setChoice]=useState(options[0][0])
  const measure=options.some(([id])=>id===choice) ? choice : options[0][0]
  const amount=(row:ReportData['rows'][number])=>measure.startsWith('value:')
    ? row.revenue.find(r=>r.currency===measure.slice(6))?.amount ?? 0 : row[measure as Measure]
  const ranked=data.rows.map(row=>({label:row.label,value:amount(row)})).filter(row=>row.value>0).sort((a,b)=>b.value-a.value)
  const rows=ranked.slice(0,shown)
  const label=options.find(([id])=>id===measure)![1]
  return <section className="panel min-w-0" aria-label={label+' by '+breakdowns[data.by].toLowerCase()}>
    <header className="panel-header flex-wrap"><div><h2>Top {breakdowns[data.by].toLowerCase()+'s'}</h2>
      {ranked.length>shown && <p>Showing {shown} of {number.format(ranked.length)}. The table lists the rest.</p>}</div>
      <FormSelect hideLabel label="Chart measure" value={measure} onValueChange={setChoice} options={options.map(([value,label])=>({value,label}))}/>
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
