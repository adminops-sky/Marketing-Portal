import type { ReactNode } from 'react'
import Link from 'next/link'
import { FixedTable } from '@/components/data-table'
import { Empty } from '@/components/fields'
import { breakdowns, change, closingRate, money, reportLink, reportSteps, reportTable, share, workingTime, type ReportData } from './report-data'
import type { Filter, FilterKey } from './filters'
import s from './report.module.css'

const number=new Intl.NumberFormat('en-GB')
/** The address of the list behind a number. Undefined for a role that cannot open that list. */
export type ListLink=(page:'leads'|'deals',extra?:Filter,dated?:FilterKey)=>string|undefined
/** Which lists this person can open. */
export type Lists={root:string;leads:boolean;deals:boolean}
export const listLink=(lists:Lists,filter:Filter):ListLink=>(page,extra,dated)=>lists[page] ? reportLink(lists.root,filter,page,extra,dated) : undefined

export function Count({value,href}:{value:number;href?:string}) {
  return href && value ? <Link prefetch={false} className={s.count} href={href}>{number.format(value)}</Link> : number.format(value)
}

/** One measure, one bar for each row, and the exact number beside it. A full bar is `whole`, or else the longest row. */
export function Bars({rows,whole,quiet}:{rows:{key:string;label:ReactNode;value:number;href?:string;note?:ReactNode}[];whole?:number;quiet?:boolean}) {
  const full=whole || Math.max(1,...rows.map(row=>row.value))
  return <ul className={s.bars}>{rows.map(({key,label,value,href,note})=><li key={key}>
    <span>{label}</span>
    <span className={s.bar} data-ended={quiet || undefined} aria-hidden><span style={{width:Math.min(100,value/full*100)+'%'}}/></span>
    <strong><Count value={value} href={href}/></strong>
    {note && <small>{note}</small>}
  </li>)}</ul>
}

export function Compared({now,before}:{now:number;before?:number}) {
  const delta=change(now,before)
  return <>{delta==null ? 'No earlier results' : (delta>0 ? '+' : '')+delta+'% from '+number.format(before!)}</>
}

/** How far the leads of the period got. Each lead counts once. */
export function StepsPanel({data,link,title='From new to won'}:{data:ReportData;link:ListLink;title?:string}) {
  const {now,before}=data.funnel
  const filters={new:{},contacted:{has:'contacted'},qualified:{has:'qualified'},won:{state:'won'},lost:{state:'lost'}}
  const row=(key:keyof typeof now,label:string,note:ReactNode)=><li key={key}>
    <span>{label}</span>
    <span className={s.bar} data-ended={key==='lost' || undefined} aria-hidden><span style={{width:(now.new ? now[key]/now.new*100 : 0)+'%'}}/></span>
    <strong><Count value={now[key]} href={link('leads',filters[key],'received')}/></strong>
    <small>{note}</small>
  </li>
  return <section className="panel min-w-0">
    <header className="panel-header"><div><h2>{title}</h2><p>The leads that arrived in this period, as they are now.</p></div></header>
    <ul className={s.steps}>
      {reportSteps(now).map(({key,label,drop})=>row(key,label,<>{drop!=null && drop+'% dropped out. '}{before && 'Period before: '+number.format(before[key])}</>))}
      {row('lost','Lost',before && 'Period before: '+number.format(before.lost))}
    </ul>
  </section>
}

export function SpeedPanel({speed}:{speed:ReportData['speed']}) {
  return <section className="panel min-w-0">
    <header className="panel-header"><div><h2>Speed</h2><p>Average working time after a person got the lead.</p></div></header>
    <dl className={s.figures}>
      {([['First attempt','attempt'],['First real contact','contact']] as const).map(([label,key])=><div key={key}>
        <dt>{label}</dt><dd>{workingTime(speed[key])}</dd><dd>{speed.before[key]==null ? 'No earlier results' : 'Period before: '+workingTime(speed.before[key])}</dd>
      </div>)}
    </dl>
  </section>
}

export function DealsPanel({data,link}:{data:ReportData;link:ListLink}) {
  const {deals,totals,before}=data
  const past=before && deals.before ? closingRate(before.won,deals.before.lost) : null
  return <section className="panel min-w-0">
    <header className="panel-header"><div><h2>Deals</h2><p>Open deals are the ones open now. Won and lost deals closed in this period.</p></div></header>
    <dl className={s.figures}>
      <div><dt>Open</dt><dd><Count value={deals.open} href={link('deals',{state:'open'})}/></dd>{!!deals.value?.length && <dd>{money(deals.value)}</dd>}</div>
      <div><dt>Won</dt><dd><Count value={totals.won} href={link('deals',{state:'won'},'closed')}/></dd>{!!data.revenue?.length && <dd>{money(data.revenue)}</dd>}</div>
      <div><dt>Lost</dt><dd><Count value={deals.lost} href={link('deals',{state:'lost'},'closed')}/></dd>{deals.before && <dd>Period before: {number.format(deals.before.lost)}</dd>}</div>
      <div><dt>Closing rate</dt><dd>{share(closingRate(totals.won,deals.lost))}</dd>{past!=null && <dd>Period before: {past}%</dd>}</div>
      {!!deals.average?.length && <div><dt>Average won deal</dt><dd>{money(deals.average.map(row=>({...row,amount:Math.round(row.amount)})))}</dd></div>}
    </dl>
    {deals.reasons.length>0 && <><h3 className="px-4 pb-1 text-sm font-semibold">Reasons lost</h3>
      <ul className={s.reasons}>{deals.reasons.map(({reason,count})=><li key={reason}><bdi>{reason}</bdi><span className="tabular-nums">{number.format(count)}</span></li>)}</ul></>}
  </section>
}

export function ResultsTable({data}:{data:ReportData}) {
  const {headers,rows}=reportTable(data)
  const by=breakdowns[data.by].toLowerCase()
  return <section className="panel min-w-0">
    <header className="panel-header"><h2>Results by {by}</h2></header>
    {rows.length ? <FixedTable label={'Results by '+by}>
      <thead><tr>{headers.map(h=><th key={h} scope="col">{h}</th>)}</tr></thead>
      <tbody>{rows.map((row,i)=><tr key={i}>{row.map((value,j)=>j
        ? <td key={j}>{typeof value==='number' ? number.format(value) : value}</td> : <th key={j} scope="row"><bdi>{value}</bdi></th>)}</tr>)}</tbody>
    </FixedTable> : <div className="border-t"><Empty title="No results for these filters"/></div>}
  </section>
}
