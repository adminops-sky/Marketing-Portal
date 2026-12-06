import Link from 'next/link'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { Notice } from '@/components/fields'
import { formatPortalTime } from '@/lib/portal-time'
import { Submit } from '@/components/submit'
import { requireWorkspaceFeature } from '@/modules/workspace/session'
import { managers, reportExportRoles, sourceAdmins } from '@/modules/workspace/contracts'
import { deleteWorkspaceRecord } from '@/modules/workspace/record-actions'
import { DeleteRecordDialog } from '@/modules/workspace/record-controls'
import { PrintReport } from '@/modules/listening/print-report'
import { reportSnapshot, reportWindow } from '@/modules/listening/report-snapshot'
import { reviewReport } from '@/modules/listening/review-report'
import { sourceProviderName } from '@/modules/listening/collection-providers'
import styles from './report.module.css'

export default async function SavedReport({params,searchParams}:{
  params:Promise<{workspace:string; report:string}>; searchParams:Promise<{notice?:string}>
}) {
  const {workspace,report}=await params
  if (!z.uuid().safeParse(report).success) notFound()
  const ctx=await requireWorkspaceFeature(workspace,'reports')
  const [saved,drafts]=await Promise.all([
    ctx.db.from('reports').select('id,title,snapshot,period_start,period_end,created_at').eq('workspace_id',workspace).eq('id',report).maybeSingle(),
    ctx.db.from('report_drafts').select('id,narrative,metric_refs,state,oauth_client_id,reviewed_at,created_at').eq('report_id',report)
      .in('state',['pending','approved']).maybeSingle(),
  ])
  if (saved.error || drafts.error) throw new Error('Report unavailable')
  if (!saved.data) notFound()
  const row=saved.data
  const data=reportSnapshot.parse(row.snapshot)
  const window=reportWindow(row.period_start,row.period_end,data)
  const draft=drafts.data
  const canReview=ctx.listeningWrite && ctx.sectionLevels.reports !== 'view' && managers.includes(ctx.role)
  const canDelete=sourceAdmins.includes(ctx.role) && ctx.sectionLevels.reports === 'full'
  return <main className={styles.page}>
    <div className={styles.tools}>
      <Link className="quiet-link" href={'/w/'+workspace+'/reports'}>← All reports</Link>
      {reportExportRoles.includes(ctx.role) ? <><PrintReport/><a className="quiet-link" href={'/w/'+workspace+'/reports/'+report+'/export'}>Download CSV</a></>:null}
      {canDelete && <DeleteRecordDialog kind="report" name={row.title} action={deleteWorkspaceRecord.bind(null,workspace,'report',report)}/>}
      <Notice code={(await searchParams).notice}/>
    </div>
    <header><p>{ctx.workspace.name}</p><h1>{row.title}</h1>
      <p>From <time dateTime={window.start}>{formatPortalTime(window.start)}</time> until <time dateTime={window.end}>{formatPortalTime(window.end)}</time></p>
      <small>Frozen <time dateTime={row.created_at}>{formatPortalTime(row.created_at)}</time> · Calculation version {data.version}</small></header>
    <section><h2>Evidence totals</h2><dl className="metadata">
      <div><dt>Signals</dt><dd>{data.signals}</dd></div><div><dt>Negative</dt><dd>{data.negative}</dd></div>
      <div><dt>Reviewed</dt><dd>{data.reviewed}</dd></div>
    </dl></section>
    <section><h2>Source evidence</h2>{data.sources.length ? <ul>{data.sources.map((s,index)=>
      <li className={styles.source} key={s.id??index}><strong>{s.name}</strong> · {sourceProviderName(s.provider)}
        {s.signals!==undefined ? <p>{s.signals} signals · {s.negative} negative · {s.reviewed} reviewed</p>:null}</li>)}</ul>
      : <p>No signals were observed during this period.</p>}</section>
    {draft ? <section className={draft.state==='pending'?styles.review:undefined}>
      <h2>{draft.state==='pending'?'Agent draft awaiting approval':'Approved agent narrative'}</h2>
      <p className={styles.narrative}>{draft.narrative}</p><small>Cited snapshot metrics · {draft.metric_refs.join(', ')}</small>
      {draft.reviewed_at ? <p>Approved <time dateTime={draft.reviewed_at}>{formatPortalTime(draft.reviewed_at)}</time></p>:null}
      {draft.state==='pending' && canReview ? <form className={styles.tools} action={reviewReport.bind(null,workspace,report,draft.id)}>
        <Submit name="decision" value="approved">Approve for export</Submit><Submit secondary name="decision" value="rejected">Reject draft</Submit>
      </form>:null}
    </section>:null}
  </main>
}
