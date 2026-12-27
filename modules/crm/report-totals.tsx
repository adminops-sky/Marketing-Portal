import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import { change, money, type Measure, type ReportData } from './report-data'
import s from './sales.module.css'

const number=new Intl.NumberFormat('en-GB')
const measures:Record<Measure,string>={inquiries:'Inquiries',qualified:'Qualified',handoffs:'Accepted handoffs',won:'Won deals'}

export function ReportTotals({data}:{data:ReportData}) {
  return <dl className={s.kpis}>
    {(Object.keys(measures) as Measure[]).map(key=>{
      const delta=change(data.totals[key],data.before?.[key])
      const Arrow=delta!=null && delta<0 ? ArrowDownRight : ArrowUpRight
      return <div key={key} className="panel p-4">
        <dt className="text-sm text-muted-foreground">{measures[key]}</dt>
        <dd className="mt-1 font-heading text-3xl font-semibold tabular-nums">{number.format(data.totals[key])}</dd>
        {key==='won' && !!data.revenue?.length && <dd className="text-sm tabular-nums">{money(data.revenue)}</dd>}
        {data.before && <dd className="mt-1 flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
          {delta==null ? 'No earlier results' : <><Arrow size={14} aria-hidden/>{delta>0 ? '+' : ''}{delta}% from {number.format(data.before[key])}</>}</dd>}
      </div>
    })}
  </dl>
}
