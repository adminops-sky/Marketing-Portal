'use client'

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart'

const config = { tasks:{label:'Rated tasks',color:'var(--primary)'} }

export function TaskRatingChart({ratings}:{ratings:number[]}) {
  const data = ratings.map((tasks,index)=>({rating:index+1,tasks}))
  const largest = Math.max(1,...ratings)
  const smallTicks = largest<=4 ? Array.from({length:largest+1},(_,index)=>index) : undefined
  return <figure className="mx-4 mb-4 border-t pt-3 sm:mx-5">
    <figcaption className="mb-1 text-sm font-semibold">Review ratings</figcaption>
    <ChartContainer config={config} className="h-40 w-full" aria-label="Number of tasks for each review rating">
      <BarChart accessibilityLayer data={data} margin={{left:0,right:6,top:8,bottom:0}}>
        <CartesianGrid vertical={false} stroke="var(--border)"/>
        <XAxis dataKey="rating" axisLine={false} tickLine={false} tickMargin={8} tick={{fill:'var(--muted-text)'}} tickFormatter={rating=>rating+'★'}/>
        <YAxis width={30} allowDecimals={false} axisLine={false} tickLine={false} tick={{fill:'var(--muted-text)'}}
          domain={smallTicks ? [0,largest] : [0,'auto']} ticks={smallTicks}/>
        <ChartTooltip content={<ChartTooltipContent labelFormatter={rating=>rating+(Number(rating)===1?' star':' stars')}/>}/>
        <Bar dataKey="tasks" fill="var(--color-tasks)" radius={[2,2,0,0]} isAnimationActive={false}/>
      </BarChart>
    </ChartContainer>
    <ul className="sr-only">{data.map(({rating,tasks})=><li key={rating}>{rating} stars, {tasks} rated tasks</li>)}</ul>
  </figure>
}
