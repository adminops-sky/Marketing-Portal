import Link from 'next/link'
import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { DataTable, TablePanel, type Column } from '@/components/data-table'
import { Empty } from '@/components/fields'
import type { TableState } from '@/lib/table-state'
import type { BulkRow } from '@/lib/bulk'
import { filterQuery, stateLabels } from './filters'
import type { Desk, Lead } from './journey'
import s from './sales.module.css'

const number=new Intl.NumberFormat('en-GB')
const day=(value:string|undefined,timeZone:string)=>value ? new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone})
  .format(new Date(value)) : '—'

export function DealsList({desk,path,table,bulk,leads,zone,owner,open}:{
  desk:Desk;path:string;table:TableState;bulk:{noun:string;rows:BulkRow[];bar:ReactNode};leads:Lead[];zone:string;owner:(lead:Lead)=>string;open:(id:string,tab?:string)=>void
}) {
  const {filter,deals,total}=desk.listing
  const columns:Column<Lead>[]=[
    {label:'Contact',cell:lead=><><button className="text-start underline-offset-4 hover:underline" type="button" onClick={()=>open(lead.id,'Progress')}>
      <bdi>{lead.contact?.name || lead.source}</bdi></button><small><bdi>{lead.interest}</bdi></small></>},
    {label:'Status',cell:lead=><Badge variant={lead.closed==='won' ? 'default' : lead.closed ? 'secondary' : 'outline'}>{stateLabels[lead.closed ?? 'open']}</Badge>},
    {label:'Value',sort:'value',cell:lead=>lead.deal?.value!=null ? [lead.deal.currency,number.format(lead.deal.value)].filter(Boolean).join(' ') : '—'},
    {label:'Expected close',sort:'expected',cell:lead=>day(lead.deal?.expected,'UTC')},
    {label:'Closed',sort:'actual',cell:lead=>day(lead.deal?.actual,zone)},
    {label:'Owner',cell:lead=><bdi>{owner(lead)}</bdi>},
    {label:'Reason',cell:lead=><bdi>{lead.deal?.reason || '—'}</bdi>},
  ]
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
    <TablePanel fill label="Deals">
      <DataTable label="Deals" table={table} columns={columns} rows={leads} total={total} bulk={bulk}
        empty={<Empty title="No matching deals">Add a deal value from the Progress tab of a lead, or change the filters.</Empty>}/>
    </TablePanel>
  </>
}
