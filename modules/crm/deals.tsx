import { CalendarClock, UserRound } from 'lucide-react'
import { PendingLink } from '@/components/pending-link'
import { BulkBar } from '@/components/bulk-actions'
import { DataTable, TablePanel, type Column } from '@/components/data-table'
import { Empty } from '@/components/fields'
import type { TableState } from '@/lib/table-state'
import { moveDeals } from './actions'
import { Board } from './board'
import { dealChanges, dealStage, dealStages, isOpen, openStages, sumDeals, type DealRow } from './deal-stages'
import { filterQuery } from './filters'
import { editable, type Desk, type Lead, type Save } from './journey'
import type { DealForm } from './record-deals'
import { money } from './report-data'
import type { Viewer } from './roles'
import { StagePicker } from './stage-picker'
import s from './sales.module.css'

const number=new Intl.NumberFormat('en-GB')
const day=(value:string,timeZone='UTC')=>new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone}).format(new Date(value))
const oneLine=(text:string|null)=><span className="whitespace-nowrap">{text || '—'}</span>

/** Every deal as a row, or as a card in the column of its stage. */
export function DealsList({wid,desk,path,table,board,user,viewer,pending,zone,owner,open,save}:{
  wid:string;desk:Desk;path:string;table:TableState;board:boolean;user:string;viewer:Viewer;pending:boolean;zone:string
  owner:(lead:Lead)=>string;open:(id:string,tab:string,deal?:DealForm)=>void;save:Save
}) {
  const {filter,deals,total}=desk.listing
  const byId=new Map(desk.leads.map(lead=>[lead.id,lead]))
  const rows=(deals?.rows ?? []).flatMap(deal=>{ const lead=byId.get(deal.lead);return lead ? [{deal,lead,id:deal.id}] : [] })
  type Row=typeof rows[number]
  const totals=(stage?:string)=>(deals?.totals ?? []).filter(row=>!stage || row.stage===stage)
  const count=(stage?:string)=>totals(stage).reduce((sum,row)=>sum+row.count,0)
  const contact=(lead:Lead)=>lead.contact?.name || lead.source
  const movable=({deal,lead}:Row)=>deal.stage!=='won' && dealChanges(lead,desk.config) && editable(lead,user,viewer.permissions)
  const move=(deal:DealRow,stage:string)=>{
    // Winning and losing need an answer first, so they open the deal.
    if (openStages.some(item=>item.id===stage)) save({kind:'deal',id:deal.lead,deal:deal.id,stage})
    else open(deal.lead,'Deals',{id:deal.id,stage})
  }
  const stageOf=(row:Row)=>movable(row) ? <StagePicker flat stages={dealStages} value={row.deal.stage} name={row.deal.name} disabled={pending} pick={stage=>move(row.deal,stage)}/>
    : <span className={s.stagePicker} data-static style={{'--stage':dealStage(row.deal.stage)?.color} as React.CSSProperties}>{dealStage(row.deal.stage)?.name}</span>

  if (board) return <Board label="Deal stages" empty="No deals" lanes={dealStages.map(stage=>({...stage,caption:money(sumDeals(totals(stage.id))),total:count(stage.id),
    items:rows.filter(row=>row.deal.stage===stage.id),more:path+filterQuery({...filter,as:undefined,deal:stage.id})}))}
    drop={(row,stage)=>{ if (!pending && movable(row)) move(row.deal,stage) }}>{row=>{
      const {deal,lead}=row
      const allowed=!pending && movable(row)
      return <article key={deal.id} aria-label={deal.name} draggable={allowed} onDragStart={event=>event.dataTransfer.setData('text/plain',deal.id)}>
        <button type="button" onClick={()=>open(lead.id,'Deals')}>
          <strong><bdi>{deal.name}</bdi></strong>
          <bdi>{contact(lead)}</bdi>
          <span className="tabular-nums">{money(sumDeals([deal])) || 'No amount yet'}</span>
          <small><UserRound size={14} aria-hidden/><bdi>{owner(lead)}</bdi></small>
          {(deal.closed_at || deal.expected) && <small><CalendarClock size={14} aria-hidden/>{deal.closed_at ? 'Closed '+day(deal.closed_at,zone) : 'Expected '+day(deal.expected!)}</small>}
        </button>
        {allowed && stageOf(row)}
      </article>
    }}</Board>

  const columns:Column<Row>[]=[
    {label:'Deal',cell:({deal,lead})=><><button className="text-start underline-offset-4 hover:underline" type="button" onClick={()=>open(lead.id,'Deals')}>
      <bdi>{deal.name}</bdi></button><small><bdi>{contact(lead)}</bdi></small></>},
    {label:'Stage',cell:row=><>{stageOf(row)}{row.deal.reason && <small>Reason: <bdi>{row.deal.reason}</bdi></small>}</>},
    {label:'Amount',sort:'value',cell:({deal})=>oneLine(money(sumDeals([deal])))},
    {label:'Expected close',sort:'expected',cell:({deal})=>oneLine(deal.expected && day(deal.expected))},
    {label:'Closed',sort:'actual',cell:({deal})=>oneLine(deal.closed_at && day(deal.closed_at,zone))},
    {label:'Owner',cell:({lead})=><bdi>{owner(lead)}</bdi>},
  ]
  const picked=rows.filter(row=>isOpen(row.deal) && movable(row))
  const leadOf=Object.fromEntries(picked.map(({deal})=>[deal.id,deal.lead]))
  return <>
    <nav className={s.phases} data-deals aria-label="Deal stages">{[undefined,...dealStages].map(stage=>
      <PendingLink key={stage?.id ?? ''} prefetch={false} scroll={false} aria-current={filter.deal===stage?.id ? 'true' : undefined}
        href={path+filterQuery({...filter,deal:stage?.id})} style={{'--stage':stage?.color} as React.CSSProperties}>
        <span>{stage?.name ?? 'All deals'}</span><strong>{number.format(count(stage?.id))}</strong>
        {/* Won, lost and open money together would say nothing, so the first number is what is still open. */}
        <small>{sumDeals(stage ? totals(stage.id) : totals().filter(isOpen)).map(sum=><span key={sum.currency}>{money([sum])}{!stage && ' open'}</span>)}</small>
      </PendingLink>)}</nav>
    <TablePanel fill label="Deals">
      <DataTable label="Deals" table={table} columns={columns} rows={rows} total={total}
        bulk={{noun:'deal',rows:picked.map(({deal,lead})=>({id:deal.id,name:deal.name+' · '+contact(lead)})),bar:<BulkBar actions={[{
          label:'Move to stage',done:'moved',options:openStages.map(({id,name})=>({value:id,label:name})),run:(chosen,stage)=>moveDeals(wid,leadOf,chosen,stage)}]}/>}}
        empty={<Empty title="No matching deals">Open a lead and add a deal under Deals, or change the filters.</Empty>}/>
    </TablePanel>
  </>
}
