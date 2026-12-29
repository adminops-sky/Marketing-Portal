import Link from 'next/link'
import { LoadFailure } from '@/components/load-failure'
import { requireWorkspace } from '@/modules/workspace/session'
import type { Filter } from './filters'
import { pagesFor } from './pages'
import { breakdowns } from './report-data'
import { DealsPanel, listLink, ResultsTable, StepsPanel, type Lists } from './report-parts'
import { ReportTotals } from './report-totals'
import { ReportView } from './report-view'
import type { Viewer } from './roles'
import { sources } from './social-types'
import { TargetProgress } from './targets'
import r from './report.module.css'
import s from './sales.module.css'

export async function readReport(wid:string,filter:Filter,download=false) {
  const {db}=await requireWorkspace(wid)
  // "all" has no dates to send. Undefined filters are left out of the request.
  const result=await db.rpc('crm_report',{wid,filter:{...filter,period:filter.period==='all' ? undefined : filter.period},download})
  // A lead form sends the number of its campaign. An imported campaign has a name for it.
  const rows=filter.by==='campaign' && result.data?.rows || [], numbers=rows.map(row=>row.label).filter(label=>/^\d{6,30}$/.test(label))
  if (numbers.length) {
    const {data}=await db.from('campaigns').select('meta_campaign_id,name').eq('workspace_id',wid).in('meta_campaign_id',numbers)
    for (const {meta_campaign_id,name} of data ?? []) {
      const row=rows.find(row=>row.label===meta_campaign_id)
      if (row && !rows.some(other=>other.label===name)) row.label=name
    }
  }
  return result
}

const openLists=(wid:string,viewer:Viewer):Lists=>({root:'/w/'+wid,leads:viewer.scope!=='none',deals:pagesFor(viewer).includes('crmDeals')})

export async function SalesReports({wid,viewer,filter}:{wid:string;viewer:Viewer;filter:Filter}) {
  const {period='last30',team,source,pipeline}=filter
  const by=filter.by && Object.hasOwn(breakdowns,filter.by) ? filter.by : 'campaign'
  const chosen={period,by,team,source,pipeline}
  async function download() {
    'use server'
    const {data,error}=await readReport(wid,chosen,true)
    return error?.code==='PT429' ? 'Too many exports. Wait a minute and try again.' : data
  }
  const {db}=await requireWorkspace(wid)
  const [{data,error},targets]=await Promise.all([readReport(wid,chosen),db.rpc('crm_targets',{wid,cmd:{kind:'data'}})])
  if (error?.code==='23514' && Object.keys(filter).length) return <div className="panel grid gap-2 p-4" role="alert"><p>One of these filters is not valid.</p>
    <Link className="quiet-link" href={'/w/'+wid+'/crm/reports'}>Clear filters</Link></div>
  if (error || !data) return <LoadFailure what="Report" from="CRM reports" error={error}/>
  return <><ReportView data={data} targets={targets.data ?? undefined} filter={chosen} lists={openLists(wid,viewer)} path={'/w/'+wid+'/crm/reports'} download={download}/>
    {targets.error && <LoadFailure what="Targets" from="CRM reports" error={targets.error}/>}</>
}

const month:Filter={period:'month',by:'campaign'}

/** Today of a role that reads totals: this month so far. */
export async function MonthTotals({wid,viewer}:{wid:string;viewer:Viewer}) {
  const {db}=await requireWorkspace(wid)
  const [{data,error},targets]=await Promise.all([readReport(wid,month),db.rpc('crm_targets',{wid,cmd:{kind:'data'}})])
  if (error || !data) return <LoadFailure what="This month" from="CRM today" error={error}/>
  const link=listLink(openLists(wid,viewer),month)
  return <section className={s.desk}>
    <ReportTotals data={data} link={link}/>
    <div className={r.pair}><StepsPanel {...{data,link}}/><DealsPanel {...{data,link}}/></div>
    <ResultsTable data={data}/>
    {targets.error || !targets.data ? <LoadFailure what="Targets" from="CRM today" error={targets.error}/> : <TargetProgress wid={wid} data={targets.data} team/>}
  </section>
}

/** In the drawer of Today, for someone who answers for revenue. */
export async function MonthPanels({wid,viewer}:{wid:string;viewer:Viewer}) {
  const {data,error}=await readReport(wid,month)
  if (error || !data) return <LoadFailure what="This month" from="CRM today" error={error}/>
  const link=listLink(openLists(wid,viewer),month)
  return <><StepsPanel {...{data,link}} title="This month, from new to won"/><DealsPanel {...{data,link}}/></>
}

/** Social sources whose forms could not become leads. */
export async function FailedSources({wid}:{wid:string}) {
  const {db}=await requireWorkspace(wid)
  const {data,error}=await db.rpc('crm_social',{wid,cmd:{kind:'data'}})
  if (error) return <LoadFailure what="Social sources" from="CRM today" error={error}/>
  const failed=data?.channels?.filter(channel=>channel.failure) ?? []
  return failed.length>0 && <div role="alert" className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
    <strong className="font-semibold">Sources with a problem</strong><span>Some forms from here did not become leads.</span>
    <ul className="contents">{failed.map(({channel,account,label,failure})=><li key={channel+account}>{sources[channel]}{label && <>, <bdi>{label}</bdi></>}: <bdi>{failure}</bdi></li>)}</ul>
    <Link className="underline underline-offset-4" href={'/w/'+wid+'/crm/needs-review?by=forms'}>Review and retry</Link>
  </div>
}
