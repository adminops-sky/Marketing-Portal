'use client'

import { createContext, useContext, useEffect, useRef, useState, type ComponentProps } from 'react'
import type { DayButton } from 'react-day-picker'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { BulkPick, useBulk } from '@/components/bulk-actions'
import { Button } from '@/components/ui/button'
import { Calendar as MonthGrid } from '@/components/ui/calendar'
import { ScrollArea } from '@/components/ui/scroll-area'
import type { AgendaItem } from './agenda'
import s from './sales.module.css'
import c from './calendar.module.css'

type Props = {items:AgendaItem[]; zone:string; open:(id:string,review?:string,tab?:string)=>void}

export function Agenda({items,zone,open,oneDay=false}:Props & {oneDay?:boolean}) {
  const pickable=useBulk().rows.length>0
  if (!items.length) return <div className={s.empty}>
    <h3>Nothing scheduled</h3><p>Schedule a meeting or follow-up from a lead record.</p>
  </div>
  const stamp=new Intl.DateTimeFormat('en-GB',{...(!oneDay && {year:'numeric',month:'short',day:'numeric'}),hour:'2-digit',minute:'2-digit',timeZone:zone})
  return items.map(({lead,task,at,label,late,review})=>
    <div key={task?.id ?? lead.id+label} className={c.row}>
      {pickable && <span data-pick><BulkPick id={lead.id}/></span>}
      <button className={c.entry} onClick={()=>open(lead.id,review,task && 'Tasks')}>
      <span className={s.time} data-late={late}><strong className={oneDay ? undefined : 'record-number'}>{stamp.format(at)}</strong>
        <small>{label}</small></span>
      <span><strong><bdi>{lead.contact?.name ?? lead.source}</bdi></strong>
        <small>{lead.interest}{task?.appointment?.mode==='online' ? ', online' :
          task?.appointment?.place ? ', '+task.appointment.place : task?.note ? ', '+task.note : ''}</small></span>
      <ChevronRight size={16} aria-hidden/>
    </button></div>)
}

const month = new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'})
const full = new Intl.DateTimeFormat('en-GB',{dateStyle:'full',timeZone:'UTC'})
const local = (day:string)=>{const [y,m,d]=day.split('-').map(Number);return new Date(y,m-1,d)}
const MonthItems = createContext<{byDay:Map<string,AgendaItem[]>;clock:Intl.DateTimeFormat}|null>(null)

function DayCell({day,modifiers,className,...props}:ComponentProps<typeof DayButton>) {
  const month=useContext(MonthItems)
  const ref=useRef<HTMLButtonElement>(null)
  useEffect(()=>{if (modifiers.focused) ref.current?.focus()},[modifiers.focused])
  const items=month?.byDay.get(day.isoDate) ?? []
  return <button {...props} ref={ref} data-date={day.isoDate} className={c.cell+' '+(className ?? '')}
    aria-label={full.format(new Date(day.isoDate))+', '+items.length+' scheduled'}>
    <b>{day.date.getDate()}</b>
    {items.length>0 && <span className={c.count} data-late={items.some(item=>item.late) || undefined}>{items.length}</span>}
    <span className={c.chips} aria-hidden>
      {items.slice(0,2).map(item=><span key={(item.task?.id ?? item.lead.id)+item.label} data-late={item.late || undefined}>
        <time>{month!.clock.format(item.at)}</time> <bdi>{item.lead.contact?.name ?? item.lead.source}</bdi></span>)}
      {items.length>2 && <small>{items.length-2} more</small>}
    </span>
  </button>
}
const monthParts = {DayButton:DayCell}

// The server sends one month at a time.
export function Calendar({items,zone,open,today,month:shown,go}:Props & {today:string;month:string;go:(month:string)=>void}) {
  const [selected,setSelected] = useState(today.startsWith(shown) ? today : shown+'-01')
  const [all,setAll] = useState(false)
  const inMonth = items.filter(item=>item.day.startsWith(shown))
  const late = inMonth.filter(item=>item.late).length
  const visible = all ? inMonth : items.filter(item=>item.day===selected)
  const byDay = Map.groupBy(items,item=>item.day)
  const clock = new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:zone})
  const shift = (months:number)=>{
    const [y,m]=shown.split('-').map(Number)
    go(new Date(Date.UTC(y,m-1+months,1)).toISOString().slice(0,7))
  }
  function pick(day:string) {
    setSelected(day)
    setAll(false)
  }
  return <div className={c.layout}>
    <section className="panel" aria-label="Choose a date">
      <header className={c.bar}>
        <div><h2>{month.format(new Date(shown+'-01'))}</h2>
          <p>{inMonth.length ? inMonth.length+' scheduled'+(late ? ', '+late+' late' : '') : 'Nothing scheduled this month'}</p></div>
        <div className="flex items-center">
          <Button variant="ghost" size="icon" aria-label="Previous month" onClick={()=>shift(-1)}><ChevronLeft/></Button>
          <Button variant="outline" size="sm" onClick={()=>today.startsWith(shown) ? pick(today) : go(today.slice(0,7))}>Today</Button>
          <Button variant="ghost" size="icon" aria-label="Next month" onClick={()=>shift(1)}><ChevronRight/></Button>
        </div>
      </header>
      <MonthItems value={{byDay,clock}}>
        <MonthGrid mode="single" required hideNavigation showOutsideDays={false} components={monthParts} className="w-full p-0"
          classNames={{root:'w-full',month:'w-full',month_caption:'hidden',weekdays:'flex border-b bg-(--canvas)',weekday:'flex-1 px-1.5 py-2 text-start text-xs font-semibold text-muted-foreground',week:'flex w-full border-b last:border-b-0',
            day:'min-w-0 flex-1 border-s p-0 first:border-s-0',today:c.today,hidden:'bg-(--canvas)'}}
          month={local(shown+'-01')} today={local(today)} selected={all ? undefined : local(selected)}
          onMonthChange={next=>{if (next.getMonth()!==local(shown+'-01').getMonth()) shift(next<local(shown+'-01') ? -1 : 1)}}
          onDayClick={(_,__,event)=>pick((event.currentTarget as HTMLElement).dataset.date!)}/>
      </MonthItems>
    </section>
    <section className="panel" aria-label="Agenda">
      <header className={c.bar}>
        <div aria-live="polite"><h2>{all ? 'Whole month' : full.format(new Date(selected))}</h2>
          <p>{visible.length} scheduled</p></div>
        <Button variant="outline" size="sm" onClick={()=>setAll(!all)}><CalendarDays/>{all?'Selected day':'Whole month'}</Button>
      </header>
      <ScrollArea className={c.agenda} viewport={{tabIndex:0}}><Agenda oneDay={!all} items={visible} zone={zone} open={open}/></ScrollArea>
    </section>
  </div>
}
