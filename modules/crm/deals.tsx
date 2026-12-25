import Link from 'next/link'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { filterQuery, stateLabels } from './filters'
import type { Desk, Lead } from './journey'
import s from './sales.module.css'

const number=new Intl.NumberFormat('en-GB')
const day=(value:string|undefined,timeZone:string)=>value ? new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone})
  .format(new Date(value)) : '—'

export function DealsList({desk,path,leads,zone,owner,open}:{
  desk:Desk;path:string;leads:Lead[];zone:string;owner:(lead:Lead)=>string;open:(id:string,tab?:string)=>void
}) {
  const {filter,deals}=desk.listing
  const states=Object.entries(stateLabels).filter(([state])=>state!=='handoff' || deals?.some(d=>d.state===state))
  return <>
    <nav className={s.tiles} aria-label="Deal status">
      {states.map(([state,label])=>{
        const rows=deals?.filter(d=>d.state===state) ?? []
        const active=filter.state===state
        return <Link key={state} prefetch={false} scroll={false} aria-current={active ? 'true' : undefined}
          href={path+filterQuery({...filter,state:active ? undefined : state})}>
          <span>{label}</span><strong>{number.format(rows.reduce((sum,d)=>sum+d.count,0))}</strong>
          {rows.filter(d=>d.amount && d.currency).map(d=><small key={d.currency}>{d.currency} {number.format(d.amount!)}</small>)}
        </Link>
      })}
    </nav>
    {leads.length ? <div className="panel min-w-0" role="region" aria-label="Deals" tabIndex={0}>
      <Table className="text-sm" aria-label="Deals">
        <TableHeader><TableRow>{['Contact','Status','Value','Expected close','Closed','Owner','Reason'].map(h=><TableHead scope="col" key={h} className="px-4 text-xs text-muted-foreground">{h}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{leads.map(lead=><TableRow key={lead.id}>
          <th scope="row" className="min-w-40 px-4 py-3 text-start font-medium"><button className="underline-offset-4 hover:underline" type="button" onClick={()=>open(lead.id,'Progress')}><bdi>{lead.contact?.name || lead.source}</bdi></button>
            <small className="block font-normal text-muted-foreground"><bdi>{lead.interest}</bdi></small></th>
          <TableCell className="px-4"><Badge variant={lead.closed==='won' ? 'default' : lead.closed ? 'secondary' : 'outline'}>{stateLabels[lead.closed ?? 'open']}</Badge></TableCell>
          <TableCell className="px-4 tabular-nums">{lead.deal?.value!=null ? [lead.deal.currency,number.format(lead.deal.value)].filter(Boolean).join(' ') : '—'}</TableCell>
          <TableCell className="px-4">{day(lead.deal?.expected,'UTC')}</TableCell>
          <TableCell className="px-4">{day(lead.deal?.actual,zone)}</TableCell>
          <TableCell className="px-4"><bdi>{owner(lead)}</bdi></TableCell>
          <TableCell className="px-4"><bdi>{lead.deal?.reason || '—'}</bdi></TableCell>
        </TableRow>)}</TableBody>
      </Table>
    </div> : <div className={s.list+' '+s.empty}><h2>No matching deals</h2>
      <p>Add a deal value from the Progress tab of a lead, or change the filters.</p></div>}
  </>
}
