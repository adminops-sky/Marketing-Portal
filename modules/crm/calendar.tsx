'use client'

import { useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { AgendaItem } from './agenda'
import s from './sales.module.css'
import c from './calendar.module.css'

type Props = {items:AgendaItem[]; zone:string; open:(id:string,review?:string)=>void}

export function Agenda({items,zone,open}:Props) {
  if (!items.length) return <div className={s.empty}>
    <h3>Nothing scheduled</h3><p>Schedule a meeting or follow-up from a lead record.</p>
  </div>
  const stamp=new Intl.DateTimeFormat('en-GB',{year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:zone})
  return items.map(({lead,task,at,label,late,review})=>
    <button key={task?.id ?? lead.id+label} className={c.entry} onClick={()=>open(lead.id,review)}>
      <span className={s.time} data-late={late}><strong>{stamp.format(at)}</strong>
        <small>{label}</small></span>
      <span><strong><bdi>{lead.contact?.name ?? lead.source}</bdi></strong>
        <small>{lead.interest}{task?.appointment?.mode==='online' ? ' · Online' :
          task?.appointment?.place ? ' · '+task.appointment.place : task?.note ? ' · '+task.note : ''}</small></span>
      <ChevronRight size={16} aria-hidden/>
    </button>)
}

const month = new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'})
const full = new Intl.DateTimeFormat('en-GB',{dateStyle:'full',timeZone:'UTC'})

// The server sends one month at a time.
export function Calendar({items,zone,open,today,month:shown,go}:Props & {today:string;month:string;go:(month:string)=>void}) {
  const [selected,setSelected] = useState(today.startsWith(shown) ? today : shown+'-01')
  const [all,setAll] = useState(false)
  const date = new Date(selected)
  const offset = (months:number,day:number)=>new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+months,day))
  const first = (offset(0,1).getUTCDay()+6)%7
  const days = offset(1,0).getUTCDate()
  const iso = (d:Date)=>d.toISOString().slice(0,10)
  const counts = new Map<string,number>()
  for (const item of items) counts.set(item.day,(counts.get(item.day) ?? 0)+1)
  const inMonth = items.filter(i=>i.day.startsWith(shown))
  const visible = all ? inMonth : items.filter(i=>i.day===selected)
  function pick(day:string) {
    setSelected(day)
    setAll(false)
  }
  return <div className={c.layout}>
    <section className="panel" aria-label="Choose a date">
      <header className={c.bar}>
        <h2>{month.format(date)}</h2>
        <div className="flex items-center">
          <Button variant="ghost" size="icon" aria-label="Previous month" onClick={()=>go(iso(offset(-1,1)).slice(0,7))}><ChevronLeft/></Button>
          <Button variant="outline" size="sm" onClick={()=>today.startsWith(shown) ? pick(today) : go(today.slice(0,7))}>Today</Button>
          <Button variant="ghost" size="icon" aria-label="Next month" onClick={()=>go(iso(offset(1,1)).slice(0,7))}><ChevronRight/></Button>
        </div>
      </header>
      <div className={c.month}>
        {['Mo','Tu','We','Th','Fr','Sa','Su'].map(d=><small key={d}>{d}</small>)}
        {Array.from({length:days},(_,i)=>{
          const d=offset(0,i+1)
          const day=iso(d)
          const count=counts.get(day) ?? 0
          return <button key={day} style={i===0 ? {gridColumnStart:first+1} : undefined}
            aria-label={full.format(d)+', '+count+' scheduled'} aria-pressed={!all && day===selected}
            aria-current={day===today?'date':undefined} onClick={()=>pick(day)}>
            {i+1}{count>0 && <span>{count}</span>}
          </button>
        })}
      </div>
    </section>
    <section className="panel" aria-label="Agenda">
      <header className={c.bar}>
        <h2 aria-live="polite">{all ? 'Whole month' : full.format(date)} · {visible.length}</h2>
        <Button variant="outline" size="sm" onClick={()=>setAll(!all)}><CalendarDays/>{all?'Selected day':'Whole month'}</Button>
      </header>
      <Agenda items={visible} zone={zone} open={open}/>
    </section>
  </div>
}
