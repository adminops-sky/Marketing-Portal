import { Suspense } from 'react'
import Link from 'next/link'
import { Empty } from '@/components/fields'
import { LoadFailure } from '@/components/load-failure'
import { buttonVariants } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { groupBy } from '@/lib/group-by'
import type { WorkspaceSession } from './access'
import { ReportTrend } from './charts'
import { openStages, sumDeals } from './deal-stages'
import { filterQuery, viewLabels, type View } from './filters'
import { PhaseSplit } from './lead-views'
import { pagesFor } from './pages'
import { money } from './report-data'
import { Bars } from './report-parts'
import { readReport } from './reports'
import type { Viewer } from './roles'
import { TargetProgress } from './targets'
import r from './report.module.css'
import s from './sales.module.css'

const number=new Intl.NumberFormat('en-GB')
const waiting:View[]=['high','contact','no_next','late','unassigned']
const longest=8

/** Every lead this person can see, as it stands now. Report is one period, and Today is the work to do. */
export async function SalesOverview({ctx,viewer}:{ctx:WorkspaceSession;viewer:Viewer}) {
  const {db,workspace:{id:wid}}=ctx
  const [desk,report,targets]=await Promise.all([
    // The counts cover every lead. The page of leads that comes with them is not shown.
    db.rpc('crm_find',{wid,section:'crmLeads',filter:{size:'10'},page_index:0}),
    readReport(wid,{period:'all',by:'source'}),
    db.rpc('crm_targets',{wid,cmd:{kind:'data'}}),
  ])
  if (desk.error || !desk.data) return <LoadFailure what="Sales overview" from="CRM sales overview" error={desk.error}/>
  const root='/w/'+wid+'/crm/'
  const {config}=desk.data
  const listing={...desk.data.listing,filter:{}}
  const total=listing.stages.reduce((sum,row)=>sum+row.count,0)
  if (!total) return <div className="panel"><Empty title="No leads yet" action={<Link className={buttonVariants({variant:'outline',size:'lg'})} href={root+'leads'}>Open Leads</Link>}>
    The first lead starts these graphs.</Empty></div>
  const data=report.data
  const open=data?.work.rows.reduce((sum,row)=>sum+row.open,0) ?? 0
  const people=data?.work.rows.filter(row=>row.open>0).toSorted((a,b)=>b.open-a.open) ?? []
  // The list behind a source takes these spellings as one, the same as private.crm_source_key.
  const sources=[...groupBy(data?.rows.filter(row=>row.inquiries>0) ?? [],({label})=>label.toLowerCase().replace(/^demo · /,'').replace(/^web$/,'website')).values()]
    .map(same=>({label:same[0].label,inquiries:same.reduce((sum,row)=>sum+row.inquiries,0)})).toSorted((a,b)=>b.inquiries-a.inquiries)
  const more=(rows:unknown[])=>rows.length>longest && <p>The {longest} with the most of {number.format(rows.length)}.</p>
  return <section className={s.desk}>
    <section className="panel min-w-0">
      <header className="panel-header"><h2>All leads now, {number.format(total)}</h2><Link className="quiet-link text-sm" href={root+'leads'}>Open Leads</Link></header>
      <div className="border-t"><PhaseSplit path={root+'leads'} listing={listing} config={config}/></div>
    </section>
    {data ? <>
      <div className={s.split+' items-stretch!'}>
        <section className="panel min-w-0"><header className="panel-header"><div><h2>New inquiries and won deals</h2><p>The last {data.unit} is not over yet.</p></div>
          <Link className="quiet-link shrink-0 text-sm" href={root+'reports'}>Open Report</Link></header>
          <ReportTrend data={{trend:data.trend,unit:data.unit}} only={['inquiries','won']}/></section>
        <section className="panel flex min-w-0 flex-col [&>ul]:flex-1"><header className="panel-header"><div><h2>What waits</h2><p>Out of {number.format(open)} open leads. One lead can be in several rows.</p></div></header>
          <Bars whole={open} rows={waiting.map(view=>({key:view,label:viewLabels[view],value:listing.views[view] ?? 0,href:root+'today'+filterQuery({view})}))}/></section>
      </div>
      <div className={r.pair+' items-stretch!'}>
        <section className="panel flex min-w-0 flex-col [&>ul]:flex-1"><header className="panel-header"><div><h2>Open leads by {data.work.by}</h2>{more(people)}</div></header>
          {people.length ? <Bars quiet rows={people.slice(0,longest).map(row=>({key:row.id ?? row.label,label:<bdi>{row.label}</bdi>,value:row.open,
            href:root+'leads'+filterQuery({owner:row.id ?? 'none',state:'open'})}))}/> : <div className="border-t"><Empty title="No open leads"/></div>}</section>
        <section className="panel flex min-w-0 flex-col [&>ul]:flex-1"><header className="panel-header"><div><h2>All leads by source</h2>{more(sources)}</div></header>
          <Bars quiet rows={sources.slice(0,longest).map(row=>({key:row.label,label:<bdi>{row.label}</bdi>,value:row.inquiries,
            href:row.label==='Unspecified' ? undefined : root+'leads'+filterQuery({source:row.label})}))}/></section>
      </div>
    </> : <LoadFailure what="Report" from="CRM sales overview" error={report.error}/>}
    <div className={r.pair+' items-stretch!'}>
      {pagesFor(viewer).includes('crmDeals') && <Suspense fallback={<Skeleton className="h-64" aria-hidden/>}><OpenDeals ctx={ctx} amounts={!!data?.money}/></Suspense>}
      {targets.data ? <TargetProgress wid={wid} data={targets.data} team/> : <LoadFailure what="Targets" from="CRM sales overview" error={targets.error}/>}
    </div>
  </section>
}

async function OpenDeals({ctx,amounts}:{ctx:WorkspaceSession;amounts:boolean}) {
  const wid=ctx.workspace.id
  const {data,error}=await ctx.db.rpc('crm_find',{wid,section:'crmDeals',filter:{size:'10'},page_index:0})
  if (error || !data) return <LoadFailure what="Deals" from="CRM sales overview" error={error}/>
  const totals=data.listing.deals?.totals ?? []
  const rows=openStages.map(stage=>{
    const own=totals.filter(row=>row.stage===stage.id)
    return {key:stage.id,label:stage.name,value:own.reduce((sum,row)=>sum+row.count,0),note:amounts && money(sumDeals(own)),href:'/w/'+wid+'/crm/deals'+filterQuery({deal:stage.id})}
  })
  return <section className="panel flex min-w-0 flex-col [&>ul]:flex-1"><header className="panel-header"><h2>Open deals by stage</h2></header>
    {rows.some(row=>row.value) ? <Bars quiet rows={rows}/> : <div className="border-t"><Empty title="No open deals"/></div>}</section>
}
