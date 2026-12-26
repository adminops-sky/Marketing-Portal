import Form from 'next/form'
import Link from 'next/link'
import type { ComponentProps, ReactNode } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, Search } from 'lucide-react'
import type { BulkRow } from '@/lib/bulk'
import type { TableState } from '@/lib/table-state'
import { BulkPick, BulkPickAll, BulkRows } from './bulk-actions'
import { KeepFocus } from './keep-focus'
import { Pagination, type PageLink } from './pagination'
import { Button, buttonVariants } from './ui/button'
import { Input } from './ui/input'
import { Skeleton } from './ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table'
import s from './data-table.module.css'

export type Column<Row>={
  label:string
  cell:(row:Row)=>ReactNode
  /** What the server sorts by. Without it the heading is plain text. */
  sort?:string
  /** Takes a full line, without its label, when rows turn into cards. */
  wide?:boolean
  className?:string
}

/** The panel around a list. With `fill` the page heading, filters and pager stay in view and only the rows scroll. */
export function TablePanel({label,id,fill,children}:{label:string;id?:string;fill?:boolean;children:ReactNode}) {
  return <section id={id} aria-label={label} className={'panel '+s.panel+(fill ? ' '+s.fill : '')}>{children}</section>
}

export function TableFilters({label,table,children}:{label:string;table:TableState;children:ReactNode}) {
  return <Form action={table.path} prefetch={false} role="search" aria-label={label} className={s.filters}>
    {Object.entries(table.kept).map(([name,value])=><input key={name} type="hidden" name={name} value={value}/>)}
    {children}
    <Button type="submit" size="lg" variant="outline">Apply filters</Button>
    {table.clear && <Link prefetch={false} className={buttonVariants({size:'lg',variant:'ghost'})} href={table.clear}>Clear filters</Link>}
  </Form>
}

export function TableSearch({label,placeholder,value}:{label:string;placeholder:string;value:string}) {
  return <label className={s.search}><Search size={16} aria-hidden="true"/>
    <Input key={value} type="search" name="q" defaultValue={value} maxLength={100} aria-label={label} placeholder={placeholder}/></label>
}

function Heading({label,sort,table,linkComponent:PageLink=Link}:{label:string;sort?:string;table:TableState;linkComponent?:PageLink}) {
  if (!sort) return label
  const active=table.sort.replace(/^-/,'')===sort
  const Icon=!active ? ArrowUpDown : table.sort===sort ? ArrowUp : ArrowDown
  return <PageLink prefetch={false} className={s.sort} data-keep={'sort-'+sort} href={table.href({sort:table.sort===sort ? '-'+sort : sort})}>
    {label}<Icon size={13} aria-hidden="true"/></PageLink>
}

/** A short table that is always shown whole: the same look, with its header in view and sideways scrolling in its own box. */
export function FixedTable({label,className,...props}:ComponentProps<'table'> & {label:string}) {
  return <Table aria-label={label} className={s.table+' '+s.fixed+(className ? ' '+className : '')} {...props}
    container={{className:'portal-scroll '+s.box,role:'region','aria-label':label+' table',tabIndex:0}}/>
}

export const bulkLoading={noun:'',rows:[],bar:null}

/** Rows, headings and pager of a list. Without `rows` it draws the loading state. The server does the paging, sorting and filtering. */
export function DataTable<Row extends {id:string}>({label,columns,rows,total,table,anchor,failure,empty,linkComponent,bulk}:{
  label:string;columns:Column<Row>[];rows?:Row[];total?:number;table:TableState;failure?:ReactNode;empty?:ReactNode
  /** Replaces the plain link where a page has to keep the choices of its other sections. */
  linkComponent?:PageLink
  /** Rows get the id "anchor-row id", so a link or a saved form can return to one. */
  anchor?:string
  /** Changes to several rows at once: the rows this person may change, and the BulkBar with the actions. The loading state
      only needs to know that there will be some. */
  bulk?:{noun:string;rows:BulkRow[];bar:ReactNode}
}) {
  const instead=failure || (rows?.length===0 && empty)
  if (instead) return <KeepFocus busy={false} className={s.frame}><div role="region" aria-label={label} tabIndex={-1} className={s.message}>{instead}</div></KeepFocus>
  const pickable=rows ? !!bulk?.rows.length : !!bulk
  return <BulkRows noun={bulk?.noun ?? ''} rows={bulk?.rows ?? []}><KeepFocus busy={!rows} className={s.frame}>
    {!rows && <p className="sr-only" role="status">Loading {label.toLowerCase()}…</p>}
    <Table role="table" aria-label={label} page={table.page} size={table.size} className={s.table+' '+s.cards}
      container={{className:'portal-scroll '+s.scroll,role:'region','aria-label':label+' table',tabIndex:0,'aria-busy':!rows}}>
      <TableHeader role="rowgroup"><TableRow role="row">{pickable && <TableHead role="columnheader" data-pick><BulkPickAll/></TableHead>}{columns.map(({label,sort,className})=>
        <TableHead key={label} role="columnheader" scope="col" className={className}
          aria-sort={!sort || table.sort.replace(/^-/,'')!==sort ? undefined : table.sort===sort ? 'ascending' : 'descending'}>
          <Heading label={label} sort={sort} table={table} linkComponent={linkComponent}/></TableHead>)}</TableRow></TableHeader>
      <TableBody role="rowgroup">{rows ? rows.map(row=>
        <TableRow key={row.id} role="row" id={anchor && anchor+'-'+row.id}>{pickable && <TableCell role="cell" data-pick><BulkPick id={row.id}/></TableCell>}{columns.map(({label,cell,wide,className},index)=>index
          ? <TableCell key={label} role="cell" data-wide={wide} className={className}>
            {!wide && <span aria-hidden="true" className={s.label}>{label}</span>}{cell(row)}</TableCell>
          : <th key={label} role="rowheader" scope="row" className={className}>{cell(row)}</th>)}</TableRow>)
        : Array.from({length:Math.min(table.size,10)},(_,row)=><TableRow key={row} role="row">{pickable && <TableCell role="cell" data-pick/>}{columns.map(({label,wide})=>
          <TableCell key={label} role="cell" data-wide={wide}><Skeleton className="h-5 w-4/5"/></TableCell>)}</TableRow>)}</TableBody>
    </Table>
    <Pagination label={label+' pages'} page={table.page} size={table.size} total={rows && total} loading={!rows}
      href={page=>table.href({page:String(page)})} sizeHref={size=>table.href({size:String(size)})} linkComponent={linkComponent}/>
    {rows && pickable && bulk?.bar}
  </KeepFocus></BulkRows>
}
