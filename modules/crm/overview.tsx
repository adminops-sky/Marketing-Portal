import Link from 'next/link'
import { crmAccess, type WorkspaceSession } from './access'
import { ViewTiles } from './lead-views'
import { crmViews } from './pages'
import { ReportTrend } from './report-charts'
import { ReportTotals } from './report-totals'
import { readReport } from './reports'
import { TargetProgress } from './targets'
import s from './sales.module.css'

// Sales on the portal Overview: results for people with report access, otherwise the person's own day.
export async function SalesOverview({ctx}:{ctx:WorkspaceSession}) {
  const {viewer,pages}=await crmAccess(ctx)
  const wid=ctx.workspace.id
  const results=pages.includes('crmReports'), today=pages.includes('crmToday')
  if (!viewer || (!results && !today)) return null
  const path='/w/'+wid+'/'+crmViews[results ? 'crmReports' : 'crmToday'].path
  const [report,desk,targets]=await Promise.all([
    results ? readReport(wid,{period:'last30'}) : null,
    results ? null : ctx.db.rpc('crm_find',{wid,section:'crmToday',filter:{},page_index:0}),
    today ? ctx.db.rpc('crm_targets',{wid,cmd:{kind:'data'}}) : null,
  ])
  const team=pages.includes('crmTeamToday')
  const progress=targets?.data && targets.data.rows.some(row=>team || row.mine)
    ? <TargetProgress wid={wid} data={targets.data} team={team}/> : null
  return <section className={s.desk} aria-label="Sales">
    <header className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="text-base font-semibold">{results ? 'Sales · Last 30 days' : 'My sales day'}</h2>
      <Link className="quiet-link text-sm" href={path}>{results ? 'Open sales reports' : 'Open Today'}</Link>
    </header>
    {report?.data ? <>
      <ReportTotals data={report.data}/>
      <div className={progress ? s.split : undefined}>
        <section className="panel min-w-0" aria-label="Sales results over time"><ReportTrend data={report.data}/></section>
        {progress}
      </div>
    </> : desk?.data ? <><ViewTiles path={path} listing={desk.data.listing} views={['overdue','new','followups','meetings']}/>{progress}</>
      : <p role="alert">Sales results could not be loaded. Refresh to try again.</p>}
  </section>
}
