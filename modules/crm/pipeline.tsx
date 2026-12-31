import Link from 'next/link'
import { Empty } from '@/components/fields'
import { CalendarClock, UserRound } from 'lucide-react'
import { groupBy } from '@/lib/group-by'
import { Board } from './board'
import { display, filterQuery, type FilterKey } from './filters'
import { displayTime, movable, type Desk, type Lead, type Pipeline } from './journey'
import type { LeadLink } from './lead-rows'
import { StagePicker } from './stage-picker'
import { byPhase, phases } from './stages'
import s from './sales.module.css'

type Card = {lead:Lead; dueAt:number|null; label?:string; incomplete:boolean}

export function PipelineBoard({pipeline,rows,user,permissions,pick,open,link,names,now,zone,listing,leadsPath}:{
  pipeline:Pipeline;rows:Card[];user:string;permissions:readonly string[]
  pick:(lead:Lead,stage:string)=>void;open:(id:string,tab?:string)=>void;link:LeadLink;names:Map<string,string>
  now:number;zone:string;listing:Desk['listing'];leadsPath:string
}) {
  const active=rows.filter(({lead})=>lead.pipeline===pipeline.id && !lead.closed).map(row=>({...row,id:row.lead.id}))
  const {filter}=listing
  const totals=new Map(listing.stages.map(row=>[row.stage,row.count]))
  const filtered=Object.keys(filter).some(key=>key!=='pipeline' && !display.includes(key as FilterKey))
  const byStage=groupBy(active,({lead})=>lead.stage)
  const canMove=(lead:Lead)=>movable(lead,user,permissions)
  // Closed leads leave the board, so their stages stay in the picker only.
  const lanes=byPhase(pipeline.stages).filter(group=>group.phase!=='unqualified' || group.stages.some(stage=>totals.get(stage.id)))
    .flatMap(({phase,stages})=>stages.filter(stage=>stage.id!=='won').map(({id,name,color},index)=>{
      const items=byStage.get(id) ?? []
      return {id,name,color,caption:index ? undefined : phases[phase],items,total:totals.get(id) ?? items.length,
        more:leadsPath+filterQuery({...filter,as:undefined,pipeline:pipeline.id,stage:id,state:'open'})}
    }))
  return <section aria-label={pipeline.name+' pipeline'}>
    <div className={s.boardSummary}>
      <h2><bdi>{pipeline.name}</bdi></h2>
      <span role="status">{listing.total.toLocaleString('en-GB')} open {listing.total===1?'lead':'leads'}</span>
      <small>Qualification reviews first, then earliest deadline · {zone}</small>
    </div>
    {!active.length ? <div className="panel"><Empty title={filtered ? 'No open leads match these filters' : 'No open leads in this pipeline'}/></div> :
      <Board label="Pipeline stages" lanes={lanes} empty="No leads" drop={({lead},stage)=>{ if (canMove(lead)) pick(lead,stage) }}>{({lead,dueAt,label,incomplete})=>{
        const allowed=canMove(lead)
        const owner=lead.owner_id===user ? 'You' : lead.owner_id ? names.get(lead.owner_id) || 'Assigned' : 'Unassigned'
        return <article key={lead.id} draggable={allowed} onDragStart={e=>e.dataTransfer.setData('text/plain',lead.id)}>
          <Link {...link(lead.id,lead.review==='pending'?'Review':undefined)}>
            <strong><bdi>{lead.contact?.name || lead.source}</bdi></strong>
            <bdi>{lead.interest}</bdi>
            <small><UserRound size={14} aria-hidden/><bdi>{owner}</bdi>{lead.team && <> · <bdi>{lead.team}</bdi></>}</small>
            {lead.review==='pending' ? <span className={s.attention}>Qualification review</span>
              : lead.pending ? <span className={s.attention}>Needs review</span>
              : dueAt!=null && <small data-overdue={dueAt<now || undefined}>
                <CalendarClock size={14} aria-hidden/>{dueAt<now?'Overdue · ':''}{label} · {displayTime(dueAt,zone)}
              </small>}
          </Link>
          {incomplete && allowed && <button type="button" className={s.complete} onClick={()=>open(lead.id,'Details')}>Complete missing details</button>}
          {allowed && <StagePicker stages={pipeline.stages} value={lead.stage} name={lead.contact?.name || lead.source} pick={id=>pick(lead,id)}/>}
        </article>
      }}</Board>}
  </section>
}
