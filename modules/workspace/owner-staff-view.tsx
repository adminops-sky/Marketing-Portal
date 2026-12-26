import { ReportsTo } from './reporting-lines'
import { PermissionGroups } from './permission-groups'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, Pencil, Plus } from 'lucide-react'
import { Empty, Field } from '@/components/fields'
import { PageHeading } from '@/components/page-heading'
import { Submit } from '@/components/submit'
import { buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { ApplicationDatabase } from '@/lib/database'
import { z } from 'zod'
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
  const editable = ctx.role==='owner'
  const wid = ctx.workspace.id
  const filters = new URLSearchParams()
  if (typeof query.department==='string' && /^[A-Z][A-Z0-9]{1,7}$/.test(query.department)) filters.set('department',query.department)
  for (const name of ['q','page','size','sort']) {
    const value = query[name]
    if (typeof value==='string' && value) filters.set(name,value.slice(0,100))
  }
  const rosterQuery = filters.toString()
  const rosterPath = workspaceViewPath(wid,'staff')+(rosterQuery ? '?'+rosterQuery : '')
  const departments = await ctx.db.from('workspace_departments').select('code,name').eq('workspace_id',wid)
    .order('is_core',{ascending:false}).order('name')
  return <>
    <PageHeading title="Departments" description="Departments used in staff, tasks, and account assignments."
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
          <strong dir="auto">{department.name}</strong>
        </div>
        {editable && <div className={styles.departmentActions}>
          <DetailSheet key={department.name} title="Edit department" description={department.name}
            label={<><Pencil aria-hidden="true"/>Edit</>} accessibleLabel={'Edit department '+department.name} triggerSize="sm">
            <RecordEditForm action={saveOwnerDepartment.bind(null,wid,false,rosterQuery)} kind="department" submitLabel="Save changes">
              <input type="hidden" name="code" value={department.code}/>
              <Field label="Department name"><Input name="name" defaultValue={department.name} required maxLength={60}/></Field>
            </RecordEditForm>
          </DetailSheet>
          <DeleteRecordDialog kind="department" name={department.name} size="sm" action={deleteDepartment.bind(null,wid,department.code,rosterQuery)}
            description="Departments with assigned members or pending invitations must be cleared first."/>
        </div>}
      </li>)}
      </ul>}
    </section>
  </>
}

export async function OwnerStaffDetails({ ctx, member, returnQuery }: { ctx:Context; member:string; returnQuery:string }) {
  if (ctx.role!=='owner') notFound()
  const wid = ctx.workspace.id
  const base = workspaceViewPath(wid,'staff')
  const back = returnQuery ? base+'?'+returnQuery : base
  const [details,workload,reporting,departments] = await Promise.all([
    ctx.db.rpc('staff_directory',{wid}).eq('member_id',member).maybeSingle(),
    ownerStaffWorkload(ctx,[member]),
    ctx.db.rpc('staff_reporting_options',{wid,members:[member]}).maybeSingle(),
    ctx.db.from('workspace_departments').select('code,name').eq('workspace_id',wid),
  ])
  if (details.error || reporting.error || departments.error) throw new Error('Staff details could not load.')
  if (!details.data) notFound()
  const person = details.data
  const name = person.display_name || person.email || 'Workspace member'
  const heading = <PageHeading title="Edit staff details" description={name}
    action={<Link href={back} className={buttonVariants({variant:'outline',size:'lg'})}><ArrowLeft aria-hidden="true"/> Back to staff</Link>}/>
  if (workload.error) {
    return <>{heading}<div className="panel"><Empty title="Staff details unavailable">
      {workload.error.code==='PGRST202' ? 'Apply the staff controls database migration to edit these details.' : 'Reload the page and try again.'}
    </Empty></div></>
  }
  const departmentNames = new Map(departments.data.map(({code,name})=>[code,name]))
  const options = z.array(z.object({value:z.uuid()})).parse(reporting.data?.options ?? [])
  const eligible = new Set(options.map(option=>option.value))
  const candidates = (await staffManagerOptions(ctx,departmentNames) ?? []).filter(manager=>eligible.has(manager.id))
  const stats = workload.data[0]
  if (stats?.reports_to && !eligible.has(stats.reports_to)) {
    candidates.push({id:stats.reports_to,department:null,name:stats.supervisor_name || 'Current manager',role:'',detail:''})
  }
  return <>{heading}
    <ReportsTo ctx={ctx} member={member}/>
    {member!==ctx.user && person.member_role!=='owner' && person.member_role!=='super_admin' && <PermissionGroups ctx={ctx} member={member}/>}
    <section className="panel">
      <header className="panel-header"><h2>Profile and workload</h2></header>
      <form action={saveOwnerStaffDetails.bind(null,wid,member,returnQuery)} className="form-grid">
        <Field label="Display name"><Input name="name" defaultValue={name} required maxLength={80}/></Field>
        <Field label="Job title"><Input name="title" defaultValue={stats?.job_title ?? person.job_title} maxLength={100}/></Field>
        <AssigneePicker label="Reports to" name="supervisor" options={candidates} defaultValue={stats?.reports_to ?? ''}
          emptyLabel="No manager" placeholder="Search by name, role or department" triggerLabel="Show supervisor options"
          noResults="No matching supervisors"
          description="Choose an active manager in this workspace."/>
        <Field label="Target hours per month"><Input name="hours" type="number" min="0" max="744" step=".1"
          defaultValue={stats?.monthly_hours ?? ''}/></Field>
        <div className="form-actions"><Submit>Save details</Submit>
          <Link className={buttonVariants({variant:'outline',size:'lg'})} href={workspaceViewPath(wid,'accounts')}>
            Manage client assignments
          </Link>
        </div>
      </form>
    </section>
  </>
}
