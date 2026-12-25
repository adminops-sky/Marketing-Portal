import { useState } from 'react'
import Link from 'next/link'
import { CalendarClock, UserRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { filterQuery } from './filters'
import { displayTime, editable, missing, type Config, type Desk, type Lead, type Pipeline, type Save } from './journey'
import s from './sales.module.css'

type Card = {lead:Lead; dueAt:number|null; label?:string; incomplete:boolean}

function MoveLead({lead,pipeline,method,move,pending}:{
  lead:Lead;pipeline:Pipeline;method:Config['method'];move:(id:string,stage:string)=>void;pending:boolean
}) {
  const [target,setTarget]=useState('')
  return <form className={s.stage} onSubmit={event=>{
    event.preventDefault()
    move(lead.id,target)
  }}>
    <label><span className="sr-only">Move to</span>
      <select required value={target} disabled={pending} onChange={event=>setTarget(event.target.value)}>
        <option disabled value="">Move to…</option>
        {pipeline.stages.filter(stage=>stage.id!==lead.stage).map(stage=>
          <option key={stage.id} value={stage.id}>
            {stage.id==='qualified' && method==='review' ? 'Request review' : stage.name}
          </option>)}
      </select>
    </label>
    <Button type="submit" variant="outline" disabled={!target || pending}>Move</Button>
  </form>
}

export function PipelineBoard({config,pipeline,rows,user,permissions,save,open,pending,names,now,zone,listing,leadsPath}:{
  config:Config;pipeline:Pipeline;rows:Card[];user:string;permissions:readonly string[]
  save:Save;open:(id:string,tab?:string)=>void;pending:boolean;names:Map<string,string>
  now:number;zone:string;listing:Desk['listing'];leadsPath:string
}) {
  const active=rows.filter(({lead})=>lead.pipeline===pipeline.id && !lead.closed)
  const {filter}=listing
  const totals=new Map(listing.stages.map(row=>[row.stage,row.count]))
  const largest=Math.max(1,...totals.values())
  const filtered=Object.keys(filter).some(key=>key!=='pipeline')
  const lanes=Object.groupBy(active,({lead})=>lead.stage)
  const method=pipeline.method ?? config.method
  function canMove(lead:Lead) {
    return !pending && (!lead.pending || !!lead.owner_id) && !lead.qualified_at &&
      lead.review!=='pending' && editable(lead,user,permissions)
  }
  function move(id:string,stage:string) {
    const lead=active.find(row=>row.lead.id===id)?.lead
    if (!lead || !canMove(lead) || lead.stage===stage || !pipeline.stages.some(s=>s.id===stage)) return
    if (missing(lead,config,stage).length) return open(id,'Profile')
    if (stage==='qualified' && method==='ai') return open(id,'Progress')
    save({id,kind:stage==='qualified' ? 'qualify' : 'move',stage})
  }
  return <section aria-label={pipeline.name+' pipeline'}>
    <div className={s.boardSummary}>
      <h2><bdi>{pipeline.name}</bdi></h2>
      <span role="status">{listing.total.toLocaleString('en-GB')} open {listing.total===1?'lead':'leads'}</span>
      <small>Qualification reviews first, then earliest deadline · {zone}</small>
    </div>
    {!active.length ? <p className="panel p-4 text-sm">{filtered ? 'No open leads match these filters.' : 'No open leads in this pipeline.'}</p> :
      <div className={s.board} role="region" aria-label="Pipeline stages" tabIndex={0}>
        {pipeline.stages.map(stage=>{
          const items=lanes[stage.id] ?? []
          const total=totals.get(stage.id) ?? items.length
          return <section key={stage.id} onDragOver={e=>e.preventDefault()}
            onDrop={e=>{e.preventDefault();move(e.dataTransfer.getData('text/plain'),stage.id)}}>
            <h3><span aria-hidden style={{background:stage.color}}/>{stage.name} · {total.toLocaleString('en-GB')}</h3>
            <div className={s.share} aria-hidden><span style={{width:total/largest*100+'%',background:stage.color}}/></div>
            {!items.length && <p className="p-3 text-sm text-muted-foreground">No leads in this stage</p>}
            {items.map(({lead,dueAt,label,incomplete})=>{
              const allowed=canMove(lead)
              const owner=lead.owner_id===user ? 'You' : lead.owner_id ? names.get(lead.owner_id) || 'Assigned' : 'Unassigned'
              return <article key={lead.id} draggable={allowed} onDragStart={e=>e.dataTransfer.setData('text/plain',lead.id)}>
                <button type="button" onClick={()=>open(lead.id,lead.review==='pending'?'Progress':undefined)}>
                  <strong><bdi>{lead.contact?.name || lead.source}</bdi></strong>
                  <bdi>{lead.interest}</bdi>
                  <small><UserRound size={14} aria-hidden/><bdi>{owner}</bdi>{lead.team && <> · <bdi>{lead.team}</bdi></>}</small>
                  {lead.review==='pending' ? <span className={s.attention}>Qualification review</span>
                    : lead.pending ? <span className={s.attention}>Needs approval</span>
                    : dueAt!=null && <small data-overdue={dueAt<now || undefined}>
                      <CalendarClock size={14} aria-hidden/>{dueAt<now?'Overdue · ':''}{label} · {displayTime(dueAt,zone)}
                    </small>}
                </button>
                {incomplete && allowed && <button type="button" className={s.complete} onClick={()=>open(lead.id,'Profile')}>Complete missing details</button>}
                {allowed && <MoveLead {...{lead,pipeline,method,move,pending}}/>}
              </article>
            })}
            {total>items.length && <Link className={s.more} href={leadsPath+filterQuery({...filter,pipeline:pipeline.id,stage:stage.id,state:'open'})}>
              View all {total.toLocaleString('en-GB')}</Link>}
          </section>
        })}
      </div>}
  </section>
}
