import { DataTable, TablePanel, type Column } from '@/components/data-table'
import { Empty } from '@/components/fields'
import type { TableState } from '@/lib/table-state'
import { stateLabels } from './filters'
import type { Lead } from './journey'
import { dealValue } from './lead-rows'
import { PhoneNumber } from './phone-number'
import s from './sales.module.css'

type Customer={id:string;inquiries:Lead[]}

export function CustomersList({wid,leads,total,table,zone,owner,open}:{
  wid:string;leads:Lead[];total:number;table:TableState;zone:string;owner:(lead:Lead)=>string;open:(id:string)=>void
}) {
  const day=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:zone})
  const people=new Map<string,Lead[]>()
  for (const lead of leads) if (lead.person) people.set(lead.person,[...(people.get(lead.person) ?? []),lead])
  const rows=[...people].map(([id,inquiries])=>({id,inquiries}))
  const columns:Column<Customer>[]=[
    {label:'Customer',cell:({inquiries:[lead]})=><><button type="button" className="text-start underline-offset-4 hover:underline" onClick={()=>open(lead.id)}>
      <bdi>{lead.contact?.name || lead.source}</bdi></button>{lead.contact && <small><PhoneNumber wid={wid} id={lead.id} contact={lead.contact} name={lead.contact.name}/></small>}</>},
    {label:'Inquiries',wide:true,cell:({inquiries})=><ul className={s.inquiries}>{inquiries.map(lead=><li key={lead.id}>
      <button type="button" onClick={()=>open(lead.id)}><bdi>{lead.interest}</bdi></button> <span>{stateLabels[lead.closed ?? 'open']}</span></li>)}</ul>},
    {label:'Deal value',cell:({inquiries})=>inquiries.map(dealValue).filter(Boolean).join(' · ') || '—'},
    {label:'Owner',cell:({inquiries})=><bdi>{[...new Set(inquiries.map(owner))].join(', ')}</bdi>},
    {label:'Customer since',cell:({inquiries})=>{
      const since=inquiries.flatMap(lead=>lead.customerSince ?? []).sort()[0]
      return since ? day.format(new Date(since)) : '—'
    }},
  ]
  return <TablePanel fill label="Customers">
    <DataTable label="Customers" table={table} columns={columns} rows={rows} total={total}
      empty={<Empty title="No matching customers">Converted customers and their inquiries will appear here.</Empty>}/>
  </TablePanel>
}
