import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import { change, money, type Measure, type ReportData } from './report-data'
import { Compared, Count, type ListLink } from './report-parts'
import s from './sales.module.css'

const measures:Record<Measure,string>={inquiries:'Inquiries',qualified:'Qualified',handoffs:'Accepted handoffs',won:'Won deals'}

export function ReportTotals({data,link}:{data:ReportData;link:ListLink}) {
  // Handoffs have no list of their own dates.
  const lists:Partial<Record<Measure,string>>={inquiries:link('leads',{},'received'),qualified:link('leads',{has:'qualified'},'qualified'),won:link('deals',{state:'won'},'closed')}
  return <dl className={s.kpis}>
    {(Object.keys(measures) as Measure[]).map(key=>{
      const delta=change(data.totals[key],data.before?.[key])
      const Arrow=delta!=null && delta<0 ? ArrowDownRight : ArrowUpRight
      return <div key={key} className="panel p-4">
        <dt className="text-sm text-muted-foreground">{measures[key]}</dt>
        <dd className="mt-1 font-heading text-3xl font-semibold tabular-nums"><Count value={data.totals[key]} href={lists[key]}/></dd>
        {key==='won' && !!data.revenue?.length && <dd className="text-sm tabular-nums">{money(data.revenue)}</dd>}
        {data.before && <dd className="mt-1 flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
          {delta!=null && <Arrow size={14} aria-hidden/>}<Compared now={data.totals[key]} before={data.before[key]}/></dd>}
      </div>
    })}
  </dl>
}
