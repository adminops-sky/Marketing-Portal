'use client'

import { saved, useActionError } from './feedback'
import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SalesResults } from './sales-results'
import { downloadCsv, reportCsv, reportTables, type ReportData } from './report-data'

type Props = {
  initial:ReportData
  loadAction:(month:string,download:boolean)=>Promise<ReportData|null>
}

export function ReportView({initial,loadAction}:Props) {
  const [data,setData] = useState(initial)
  const [search,setSearch] = useState('')
  const [pending,start] = useTransition()
  const [error,setError] = useActionError()
  const failure='Could not refresh this report. Check your access and try again.'

  function refresh(month:string,download=false) {
    setError()
    start(async()=>{
      try {
        const next = await loadAction(month,download)
        if (!next || (download && !next.canExport)) return setError(failure)
        setData(next)
        if (download) {
          downloadCsv('sales-'+(month || 'all')+'.csv',reportCsv(next,search))
          saved('Sales report prepared.')
        }
      } catch {
        setError(failure)
      }
    })
  }

  return <div className="grid min-w-0 gap-4" aria-busy={pending}>
    <div className="flex flex-wrap items-end gap-3">
      <form className="flex flex-wrap items-end gap-2" onSubmit={event=>{
        event.preventDefault()
        refresh(String(new FormData(event.currentTarget).get('month') || ''))
      }}>
        <label className="grid gap-1 text-xs">Month
          <Input name="month" type="month" disabled={pending} min="1000-01" max="9999-12"/>
        </label>
        <Button type="submit" disabled={pending}>Apply</Button>
        <Button type="reset" variant="outline" disabled={pending} onClick={()=>refresh('')}>All months</Button>
      </form>
      <label className="grid min-w-0 flex-1 gap-1 text-xs">Find a campaign, pipeline or agent
        <Input type="search" value={search} disabled={pending} onChange={e=>setSearch(e.target.value)}/>
      </label>
      {data.canExport && <Button variant="outline" disabled={pending} onClick={()=>refresh(data.month,true)}>Export CSV</Button>}
    </div>
    {error && <p role="alert">{error}</p>}
    <p className="text-sm text-muted-foreground" role="status">{pending?'Updating…':(data.month || 'All months')+' · '+data.zone}
      {' · '}Search filters table rows only. Overall results and meeting totals cover the full period.</p>
    <SalesResults totals={data.totals} pipelines={[]}/>
    {reportTables(data,search).map(({title,headers,rows})=>
      <section className="panel min-w-0" key={title}>
        <header className="panel-header"><h2>{title}</h2></header>
        {title==='Agent contributions' && <p className="px-4 pb-3 text-xs text-muted-foreground">
          Credit stays with the person who completed each milestone, by event date.</p>}
        {title==='Workload and response' && <p className="px-4 pb-3 text-xs text-muted-foreground">
          Workload is current. Response times use working minutes from assignment to the first recorded event. A dash means no measurement.</p>}
        {rows.length ? <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={title}>
          <table className="w-full text-right text-sm tabular-nums" aria-label={title}>
            <thead><tr>{headers.map(h=><th scope="col" key={h} className="border-t px-4 py-2 text-xs font-medium text-muted-foreground first:text-left">{h}</th>)}</tr></thead>
            <tbody>{rows.map((row,i)=><tr key={i}>{row.map((v,j)=>
              <td key={headers[j]} className="border-t px-4 py-3 first:text-left first:font-medium first:min-w-32 first:wrap-anywhere">{v}</td>)}</tr>)}</tbody>
          </table>
        </div> : <p className="border-t p-4 text-sm text-muted-foreground">{search.trim()?'No matching rows.':'No results for this period.'}</p>}
      </section>)}
  </div>
}
