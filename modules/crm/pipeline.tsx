import Link from 'next/link'
import { CalendarClock, UserRound } from 'lucide-react'
import { filterQuery } from './filters'
import { displayTime, movable, type Desk, type Lead, type Pipeline } from './journey'
import { StagePicker } from './stage-picker'
import { byPhase, phases } from './stages'
import s from './sales.module.css'

type Card = {lead:Lead; dueAt:number|null; label?:string; incomplete:boolean}

export function PipelineBoard({pipeline,rows,user,permissions,pick,open,pending,names,now,zone,listing,leadsPath}:{
  pipeline:Pipeline;rows:Card[];user:string;permissions:readonly string[]
  pick:(lead:Lead,stage:string)=>void;open:(id:string,tab?:string)=>void;pending:boolean;names:Map<string,string>
  now:number;zone:string;listing:Desk['listing'];leadsPath:string
}) {
  const active=rows.filter(({lead})=>lead.pipeline===pipeline.id && !lead.closed)
  const {filter}=listing
  const totals=new Map(listing.stages.map(row=>[row.stage,row.count]))
  const largest=Math.max(1,...totals.values())
  const filtered=Object.keys(filter).some(key=>key!=='pipeline')
  const lanes=Object.groupBy(active,({lead})=>lead.stage)
  const canMove=(lead:Lead)=>!pending && movable(lead,user,permissions)
  function drop(id:string,stage:string) {
    const lead=active.find(row=>row.lead.id===id)?.lead
    if (lead && canMove(lead) && lead.stage!==stage) pick(lead,stage)
  }
  // Closed leads leave the board, so their stages stay in the picker only.
  const columns=byPhase(pipeline.stages).filter(group=>group.phase!=='unqualified' || group.stages.some(stage=>totals.get(stage.id)))
    .flatMap(({phase,stages})=>stages.filter(stage=>stage.id!=='won').map((stage,index)=>({stage,phase:index ? undefined : phases[phase]})))
  return <section aria-label={pipeline.name+' pipeline'}>
    <div className={s.boardSummary}>
      <h2><bdi>{pipeline.name}</bdi></h2>
      <span role="status">{listing.total.toLocaleString('en-GB')} open {listing.total===1?'lead':'leads'}</span>
      <small>Qualification reviews first, then earliest deadline · {zone}</small>
    </div>
    {!active.length ? <p className="panel p-4 text-sm">{filtered ? 'No open leads match these filters.' : 'No open leads in this pipeline.'}</p> :
      <div className={s.board} role="region" aria-label="Pipeline stages" tabIndex={0}>
        {columns.map(({stage,phase})=>{
          const items=lanes[stage.id] ?? []
          const total=totals.get(stage.id) ?? items.length
          return <section key={stage.id} data-empty={!total || undefined} onDragOver={e=>e.preventDefault()}
            onDrop={e=>{e.preventDefault();drop(e.dataTransfer.getData('text/plain'),stage.id)}}>
            <p className={s.phase}>{phase}</p>
            <h3><span aria-hidden style={{background:stage.color}}/>{stage.name} · {total.toLocaleString('en-GB')}</h3>
            <div className={s.share} aria-hidden><span style={{width:total/largest*100+'%',background:stage.color}}/></div>
            {!items.length && <p className="p-3 text-sm text-muted-foreground">No leads</p>}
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
                {allowed && <StagePicker stages={pipeline.stages} value={lead.stage} name={lead.contact?.name || lead.source} pick={id=>pick(lead,id)}/>}
              </article>
            })}
            {total>items.length && <Link className={s.more} href={leadsPath+filterQuery({...filter,pipeline:pipeline.id,stage:stage.id,state:'open'})}>
              View all {total.toLocaleString('en-GB')}</Link>}
          </section>
        })}
      </div>}
  </section>
}
