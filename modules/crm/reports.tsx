import Link from 'next/link'
import { LoadFailure } from '@/components/load-failure'
import { requireWorkspace } from '@/modules/workspace/session'
import type { Filter } from './filters'
import { ReportView } from './report-view'

async function readReport(wid:string,filter:Filter,download=false) {
  const {db}=await requireWorkspace(wid)
  // "all" has no dates to send. Undefined filters are left out of the request.
  return db.rpc('crm_report',{wid,filter:{...filter,period:filter.period==='all' ? undefined : filter.period},download})
}

export async function SalesReports({wid,filter}:{wid:string;filter:Filter}) {
  const {period='last30',by,team,source,pipeline}=filter
  const chosen={period,by,team,source,pipeline}
  async function download() {
    'use server'
    const {data,error}=await readReport(wid,chosen,true)
    return error?.code==='PT429' ? 'Too many exports. Wait a minute and try again.' : data
  }
  const {data,error}=await readReport(wid,chosen)
  if (error?.code==='23514' && Object.keys(filter).length) return <div className="panel grid gap-2 p-4" role="alert"><p>One of these filters is not valid.</p>
    <Link className="quiet-link" href={'/w/'+wid+'/crm/reports'}>Clear filters</Link></div>
  if (error || !data) return <LoadFailure what="Reports" from="CRM reports" error={error}/>
  return <ReportView data={data} filter={chosen} path={'/w/'+wid+'/crm/reports'} download={download}/>
}
