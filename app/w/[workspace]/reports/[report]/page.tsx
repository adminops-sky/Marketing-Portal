import Link from 'next/link'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { Notice } from '@/components/fields'
import { formatPortalTime } from '@/lib/portal-time'
import { requireWorkspaceFeature } from '@/modules/workspace/session'
import { reportExportRoles, sourceAdmins } from '@/modules/workspace/contracts'
import { deleteWorkspaceRecord } from '@/modules/workspace/record-actions'
import { AssigneePicker } from '@/modules/workspace/assignee-picker'
import { DeleteRecordDialog, RecordEditForm } from '@/modules/workspace/record-controls'
import { PrintReport } from '@/modules/listening/print-report'
import { reportSnapshot, reportWindow } from '@/modules/listening/report-snapshot'
import { assignReportReviewer } from '@/modules/listening/review-report'
import { sourceProviderName } from '@/modules/listening/collection-providers'
import styles from './report.module.css'

const reviewDetails=z.object({
  reviewer:z.uuid().nullable(),reviewerName:z.string().nullable(),canAssign:z.boolean(),
  options:z.array(z.object({id:z.uuid(),name:z.string()})),
})

export default async function SavedReport({params,searchParams}:{
  params:Promise<{workspace:string; report:string}>; searchParams:Promise<{notice?:string}>
}) {
  const {workspace,report}=await params
  if (!z.uuid().safeParse(report).success) notFound()
  const ctx=await requireWorkspaceFeature(workspace,'reports')
  const [saved,review]=await Promise.all([
    ctx.db.from('reports').select('id,title,snapshot,period_start,period_end,created_at').eq('workspace_id',workspace).eq('id',report).maybeSingle(),
    ctx.db.rpc('saved_report_review',{wid:workspace,rid:report}),
  ])
  if (saved.error) throw new Error('Report unavailable')
  if (!saved.data) notFound()
  const row=saved.data
  const data=reportSnapshot.parse(row.snapshot)
  const window=reportWindow(row.period_start,row.period_end,data)
  const assignment=reviewDetails.safeParse(review.data)
  const reviewAccess=assignment.data
  const reviewers=reviewAccess?.options ?? []
  const assigned=reviewAccess?.reviewer
  if (assigned && !reviewers.some(option=>option.id===assigned))
    reviewers.push({id:assigned,name:reviewAccess?.reviewerName ?? 'Workspace member'})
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
    <section aria-labelledby="report-shared">
      <h2 id="report-shared">Shared with</h2>
      {reviewAccess?.canAssign ? <RecordEditForm submitLabel="Save"
        action={assignReportReviewer.bind(null,workspace,report)}>
        <AssigneePicker label="Person" name="reviewer" options={reviewers} defaultValue={assigned ?? ''}
          emptyLabel="Nobody" placeholder="Search people" triggerLabel="Show people" noResults="No matching people"
          description="This person gets a notice and can open the report, also without access to its clients."/>
      </RecordEditForm> : <p>{assignment.success ? (reviewAccess?.reviewerName ?? 'Nobody') : 'Sharing details are unavailable.'}</p>}
    </section>
    <section><h2>Evidence totals</h2><dl className="metadata">
      <div><dt>Signals</dt><dd>{data.signals}</dd></div><div><dt>Negative</dt><dd>{data.negative}</dd></div>
      <div><dt>Reviewed</dt><dd>{data.reviewed}</dd></div>
    </dl></section>
    <section><h2>Source evidence</h2>{data.sources.length ? <ul>{data.sources.map((s,index)=>
      <li className={styles.source} key={s.id??index}><strong>{s.name}</strong> · {sourceProviderName(s.provider)}
        {s.signals!==undefined ? <p>{s.signals} signals · {s.negative} negative · {s.reviewed} reviewed</p>:null}</li>)}</ul>
      : <p>No signals were observed during this period.</p>}</section>
  </main>
}
