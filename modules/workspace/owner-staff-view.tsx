import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, Pencil, Plus } from 'lucide-react'
import { Empty, Field } from '@/components/fields'
import { LoadFailure } from '@/components/load-failure'
import { PageHeading } from '@/components/page-heading'
import { Submit } from '@/components/submit'
import { buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { ApplicationDatabase } from '@/lib/database'
import { z } from 'zod'
import directoryStyles from './directory.module.css'
import { digitalDepartment } from './contracts'
import { staffListQuery } from './member-profiles'
import { staffManagerOptions } from './staff-manager-options'
import { AssigneePicker } from './assignee-picker'
import { workspaceViewPath } from './navigation'
import { deleteDepartment, saveOwnerDepartment, saveOwnerStaffDetails } from './owner-staff-actions'
import { DetailSheet } from './detail-sheet'
import { DeleteRecordDialog, RecordEditForm } from './record-controls'
import type { requireWorkspace } from './session'
import styles from './staff.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
type StaffWorkload = ApplicationDatabase['public']['Functions']['owner_staff_workload']['Returns'][number]

export async function ownerStaffWorkload(ctx: Context, members: string[]) {
  if (ctx.role!=='owner' || !members.length) return { data:[] as StaffWorkload[],error:null }
  return ctx.db.rpc('owner_staff_workload',{wid:ctx.workspace.id,member_ids:members})
}

export async function DepartmentManager({ctx,query}:{ctx:Context;query:Record<string,string|string[]|undefined>}) {
  if (!['owner','admin'].includes(ctx.role) || !ctx.features.includes('staff')) notFound()
  const editable = ctx.sectionLevels.staff==='full'
  const wid = ctx.workspace.id
  const rosterQuery = staffListQuery(query)
  const rosterPath = workspaceViewPath(wid,'staff')+(rosterQuery ? '?'+rosterQuery : '')
  const departments = await ctx.db.from('workspace_departments').select('code,name').eq('workspace_id',wid)
    .order('is_core',{ascending:false}).order('name')
  return <>
    <PageHeading title="Departments" description="Departments used in staff, tasks, and client assignments."
      action={<div className={styles.departmentActions}>
        <Link className={buttonVariants({variant:'outline',size:'lg'})} href={rosterPath}>
          <ArrowLeft aria-hidden="true"/>Back to staff
        </Link>
        {editable && !departments.error && <DetailSheet key={departments.data.map(({code})=>code).join(',')} primary
          title="Add department" description="Give the department a name and a short code."
          label={<><Plus aria-hidden="true"/>Add department</>}>
          <RecordEditForm action={saveOwnerDepartment.bind(null,wid,true,rosterQuery)} kind="department" submitLabel="Add department">
            <Field label="Department name"><Input name="name" maxLength={60} required/></Field>
            <Field label="Department code"><Input name="code" placeholder="STR" pattern="[A-Za-z][A-Za-z0-9]{1,7}" maxLength={8} required/></Field>
          </RecordEditForm>
        </DetailSheet>}
      </div>}/>
    <section className="panel" aria-label="Workspace departments">
      {departments.error ? <Empty title="Departments couldn’t load">Refresh this page to try again.</Empty>
        : departments.data.length===0 ? <Empty title="No departments yet">Add a department to organize the workspace.</Empty>
        : <ul className={styles.departmentList}>
      {departments.data.map(department=><li key={department.code}>
        <div className={styles.departmentIdentity}>
          <span className="badge">{department.code}</span>
          <div className="min-w-0"><strong dir="auto">{department.name}</strong>
            {department.code===digitalDepartment && <small className="block text-muted-foreground">Opens Market Intelligence, its reports and Company Portfolio for heads, managers, team leads and analysts, so it cannot be deleted.</small>}</div>
        </div>
        {editable && <div className={styles.departmentActions}>
          <DetailSheet key={department.name} title="Edit department" description={department.name}
            label={<><Pencil aria-hidden="true"/>Edit</>} accessibleLabel={'Edit department '+department.name} triggerSize="sm">
            <RecordEditForm action={saveOwnerDepartment.bind(null,wid,false,rosterQuery)} kind="department" submitLabel="Save changes">
              <input type="hidden" name="code" value={department.code}/>
              <Field label="Department name"><Input name="name" defaultValue={department.name} required maxLength={60}/></Field>
            </RecordEditForm>
          </DetailSheet>
          {department.code!==digitalDepartment && <DeleteRecordDialog kind="department" name={department.name} size="sm" action={deleteDepartment.bind(null,wid,department.code,rosterQuery)}
            description="Departments with assigned members or pending invitations must be cleared first."/>}
        </div>}
      </li>)}
      </ul>}
    </section>
  </>
}

export async function OwnerStaffDetails({ ctx, member, returnQuery }: { ctx:Context; member:string; returnQuery:string }) {
  if (ctx.role!=='owner') notFound()
  const wid = ctx.workspace.id
  const [details,workload,reporting,managers] = await Promise.all([
    ctx.db.rpc('staff_directory',{wid}).eq('member_id',member).maybeSingle(),
    ownerStaffWorkload(ctx,[member]),
    ctx.db.rpc('staff_reporting_options',{wid,members:[member]}).maybeSingle(),
    staffManagerOptions(ctx,ctx.db.from('workspace_departments').select('code,name').eq('workspace_id',wid)
      .then(({data})=>new Map(data?.map(({code,name})=>[code,name])))),
  ])
  const error = details.error ?? workload.error ?? reporting.error
  if (error) return <section className="panel"><LoadFailure what="Staff details" from="Staff details" error={error}/></section>
  if (!details.data) notFound()
  const person = details.data
  const options = z.array(z.object({value:z.uuid()})).parse(reporting.data?.options ?? [])
  const eligible = new Set(options.map(option=>option.value))
  const candidates = (managers ?? []).filter(manager=>eligible.has(manager.id))
  const stats = workload.data?.[0]
  if (stats?.reports_to && !eligible.has(stats.reports_to)) {
    candidates.push({id:stats.reports_to,department:null,name:stats.supervisor_name || 'Current manager',role:'',detail:''})
  }
  const logged = (stats?.logged_seconds ?? 0)/3600
  const hours = (value:number) => value.toLocaleString('en',{maximumFractionDigits:1})+' h'
  return <div className={directoryStyles.record}>
    <section className="panel">
      <header className="panel-header"><div><h2>Personal details</h2><p>Shown across this workspace.</p></div></header>
      <form action={saveOwnerStaffDetails.bind(null,wid,member,returnQuery)} className="form-grid">
        <Field label="Display name"><Input name="name" defaultValue={person.display_name ?? ''} required maxLength={80}/></Field>
        <Field label="Job title"><Input name="title" defaultValue={stats?.job_title ?? person.job_title} maxLength={100}/></Field>
        <AssigneePicker label="Reports to" name="supervisor" options={candidates} defaultValue={stats?.reports_to ?? ''}
          emptyLabel="No manager" placeholder="Search by name, role or department" triggerLabel="Show supervisor options"
          noResults="No matching supervisors"
          description="Choose an active manager in this workspace."/>
        <Field label="Target hours per month"><Input name="hours" type="number" min="0" max="744" step=".1"
          defaultValue={stats?.monthly_hours ?? ''}/></Field>
        <div className="form-actions"><Submit>Save details</Submit></div>
      </form>
    </section>
    {stats && <aside className={'panel '+directoryStyles.recordInfo} aria-labelledby="staff-workload">
      <h2 id="staff-workload">Workload</h2>
      <dl className={directoryStyles.facts}>
        <div><dt>Last 30 days</dt><dd>{hours(logged)}</dd></div>
        <div><dt>Monthly target</dt><dd>{stats.monthly_hours===null ? 'Not set' : hours(stats.monthly_hours)}</dd></div>
        <div><dt>Clients</dt><dd>{stats.active_accounts}</dd></div>
      </dl>
      <div><Link className="quiet-link" href={workspaceViewPath(wid,'accounts')}>Manage client assignments</Link></div>
    </aside>}
  </div>
}
