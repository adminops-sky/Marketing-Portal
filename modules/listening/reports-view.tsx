import Link from 'next/link'
import { reports } from '@/modules/workspace/data'
import { ArrowUpRight, CheckCircle2, Plus } from 'lucide-react'
import { BulkBar, BulkPick, BulkPickAll, BulkRows } from '@/components/bulk-actions'
import { Empty, Field } from '@/components/fields'
import { PageHeading } from '@/components/page-heading'
import { Pagination } from '@/components/pagination'
import { Submit } from '@/components/submit'
import { DatePickerField } from '@/components/ui/date-picker'
import { Input } from '@/components/ui/input'
import { workspaceAction } from '@/modules/workspace/actions'
import { changeRecords } from '@/modules/workspace/bulk-changes'
import { deleteWorkspaceRecord } from '@/modules/workspace/record-actions'
import { DeleteRecordDialog } from '@/modules/workspace/record-controls'
import { listeningRoles, reportExportRoles, sourceAdmins } from '@/modules/workspace/contracts'
import { requireWorkspace } from '@/modules/workspace/session'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { LoadFailure } from '@/components/load-failure'
import { tableState } from '@/lib/table-state'
import { formatPortalTime } from '@/lib/portal-time'
import { reportWindow } from './report-snapshot'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

export async function Reports({ ctx,query }: {ctx:Context;query:Record<string,unknown>}) {
  const table = tableState(workspaceViewPath(ctx.workspace.id,'reports'),query)
  const {rows:items,page,total,error} = await reports(ctx,table.page,table.size)
  const create = workspaceAction.bind(null,ctx.workspace.id,'report')
  const canDelete = sourceAdmins.includes(ctx.role) && ctx.sectionLevels.reports === 'full'
  return <>
    <PageHeading title="Reports" description="Save fixed counts from collected evidence for a selected date range. A report holds the sources you can open. Others can read it when they can open all of them."/>
    {ctx.listeningWrite && ctx.sectionLevels.reports !== 'view' && listeningRoles.includes(ctx.role) ? <details open={!items.length && !error} className="panel create-panel"><summary><Plus size={17}/> Create report</summary>
      <form action={create} className="form-grid">
        <Field label="Report name"><Input name="title" required maxLength={100}/></Field>
        <DatePickerField label="From date" name="period_start" required/>
        <DatePickerField label="To date, inclusive" name="period_end" required/>
        <div className="form-actions"><Submit>Save snapshot</Submit></div>
      </form>
    </details> : null}
    {error ? <LoadFailure what="Reports" from="Reports" error={error}/> : items.length ? <BulkRows noun="report" rows={canDelete ? items.map(({id,title})=>({id,name:title})) : []}>
      <div className="mb-2"><BulkPickAll/></div><div className="card-grid">{items.map(item=>{
      const window = reportWindow(item.period_start,item.period_end,item.snapshot)
      return <article key={item.id} className="panel item-panel">
      <div className="flex items-center justify-between gap-2"><span className="badge badge-green"><CheckCircle2 size={14}/> Snapshot</span><BulkPick id={item.id}/></div><h2><Link href={'/w/'+ctx.workspace.id+'/reports/'+item.id}>{item.title}</Link></h2>
      <p><time dateTime={window.start}>{formatPortalTime(window.start)}</time> until <time dateTime={window.end}>{formatPortalTime(window.end)}</time></p>
      <dl className="metadata"><div><dt>Signals</dt><dd>{item.snapshot.signals}</dd></div><div><dt>Negative</dt><dd>{item.snapshot.negative}</dd></div>
        <div><dt>Reviewed</dt><dd>{item.snapshot.reviewed}</dd></div><div><dt>Source set</dt><dd>{item.snapshot.sources.length} sources</dd></div></dl>
      <small>Generated <time dateTime={item.created_at}>{formatPortalTime(item.created_at)}</time></small>
      {reportExportRoles.includes(ctx.role) ? <div className="record-details"><a className="quiet-link" href={'/w/'+ctx.workspace.id+'/reports/'+item.id+'/export'}>Download CSV <ArrowUpRight size={15}/></a></div> : null}
      {item.snapshot.sources.length ? <details className="record-details"><summary>View source set</summary>
        <ul>{item.snapshot.sources.map(source=><li key={source.name+source.provider}>{source.name} · {source.provider}</li>)}</ul>
      </details> : null}
      {canDelete && <div className="mt-3"><DeleteRecordDialog kind="report" name={item.title}
        action={deleteWorkspaceRecord.bind(null,ctx.workspace.id,'report',item.id)}/></div>}
    </article>})}</div>
      <BulkBar actions={[{label:'Delete',done:'deleted',run:changeRecords.bind(null,ctx.workspace.id,'deleteReports'),
        confirm:'This is permanent. It also deletes their saved drafts.'}]}/></BulkRows> : <section className="panel"><Empty title="No report snapshots">Choose a reporting period to record its current source set and counts.</Empty></section>}
    <Pagination label="Report pages" page={page} size={table.size} total={total}
      href={n=>table.href({page:String(n)})} sizeHref={n=>table.href({size:String(n)})}/>
  </>
}
