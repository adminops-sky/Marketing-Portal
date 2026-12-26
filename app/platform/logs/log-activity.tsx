'use client'

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart'
import { formatPortalDate } from '@/lib/portal-time'
import styles from '../platform.module.css'

const kinds=[
  {key:'sign-in',label:'Sign-ins',color:'var(--series-blue)'},
  {key:'account',label:'Account changes',color:'var(--series-orange)'},
  {key:'staff',label:'Staff changes',color:'var(--series-qualified)'},
  {key:'work',label:'Workspace activity',color:'var(--series-won)'},
] as const
const dayLabel=(day:string)=>formatPortalDate(day+'T12:00:00Z',true)

export function LogActivity({days,from,to}:{days:{day:string;kind:string;events:number}[];from:string;to:string}) {
  const shown=kinds.map(kind=>({...kind,total:days.reduce((sum,row)=>sum+(row.kind===kind.key?row.events:0),0)})).filter(kind=>kind.total)
  const data:Record<string,string|number>[]=[]
  for (let at=Date.parse(from);at<=Date.parse(to);at+=86_400_000) {
    const day=new Date(at).toISOString().slice(0,10)
    data.push({day,...Object.fromEntries(shown.map(kind=>[kind.key,days.find(row=>row.day===day && row.kind===kind.key)?.events ?? 0]))})
  }
  return <figure className={styles.logChart}>
    <figcaption>
      <ul aria-label="Events by type">{shown.map(kind=><li key={kind.key}>
        <span aria-hidden="true" style={{background:kind.color}}/>{kind.label} <strong>{kind.total.toLocaleString('en')}</strong></li>)}</ul>
    </figcaption>
    <ChartContainer aria-label="Events each day by type" className="aspect-auto h-44 w-full"
      config={Object.fromEntries(shown.map(kind=>[kind.key,{label:kind.label,color:kind.color}]))}>
      <BarChart accessibilityLayer data={data} margin={{left:0,right:4,top:8,bottom:0}}>
        <CartesianGrid vertical={false} stroke="var(--line)"/>
        <XAxis dataKey="day" tickFormatter={dayLabel} tickLine={false} axisLine={false} tickMargin={8} minTickGap={36}/>
        <YAxis width={34} tickLine={false} axisLine={false} allowDecimals={false}/>
        <ChartTooltip cursor={{fill:'var(--tint)'}} content={<ChartTooltipContent labelFormatter={value=>typeof value==='string'?dayLabel(value):value}/>}/>
        {shown.map(kind=><Bar key={kind.key} dataKey={kind.key} stackId="events" fill={kind.color} stroke="var(--surface)" strokeWidth={1}
          maxBarSize={24} isAnimationActive={false}/>)}
      </BarChart>
    </ChartContainer>
  </figure>
}
