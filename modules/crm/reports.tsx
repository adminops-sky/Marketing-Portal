import { requireWorkspace } from '@/modules/workspace/session'
import { ReportView } from './report-view'

export async function SalesReports({wid}:{wid:string}) {
  async function load(month:string, download:boolean) {
    'use server'
    if (typeof month!=='string' || typeof download!=='boolean') return null
    const {db} = await requireWorkspace(wid)
    const {data,error} = await db.rpc('crm_reports',{wid,month,download})
    return error ? null : data
  }

  const initial = await load('',false)
  if (!initial) return <p role="alert">Reports could not be loaded. Refresh to check access.</p>
  return <ReportView key={wid} initial={initial} loadAction={load}/>
}
