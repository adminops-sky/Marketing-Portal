import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, Pencil, Plus } from 'lucide-react'
import { Empty, Field } from '@/components/fields'
import { PageHeading } from '@/components/page-heading'
import { Submit } from '@/components/submit'
import { buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { ApplicationDatabase } from '@/lib/database'
import type { Role } from './contracts'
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
  if (ctx.role!=='owner' || !ctx.features.includes('staff')) notFound()
  const wid = ctx.workspace.id
  const filters = new URLSearchParams()
  if (typeof query.department==='string' && /^[A-Z][A-Z0-9]{1,7}$/.test(query.department)) filters.set('department',query.department)
  if (typeof query.page==='string' && /^[1-9][0-9]{0,4}$/.test(query.page)) filters.set('page',query.page)
  const rosterQuery = filters.toString()
  const rosterPath = workspaceViewPath(wid,'staff')+(rosterQuery ? '?'+rosterQuery : '')
  const departments = await ctx.db.from('workspace_departments').select('code,name').eq('workspace_id',wid)
    .order('is_core',{ascending:false}).order('name')
  return <>
    <PageHeading title="Departments" description="Manage the departments used in staff, tasks, and account assignments."
      action={<div className={styles.departmentActions}>
        <Link className={buttonVariants({variant:'outline',size:'lg'})} href={rosterPath}>
          <ArrowLeft aria-hidden="true"/>Back to staff
        </Link>
        {!departments.error && <DetailSheet key={departments.data.map(({code})=>code).join(',')} primary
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
        <div className={styles.departmentActions}>
          <DetailSheet key={department.name} title="Edit department" description={department.name}
            label={<><Pencil aria-hidden="true"/>Edit</>} accessibleLabel={'Edit department '+department.name} triggerSize="sm">
            <RecordEditForm action={saveOwnerDepartment.bind(null,wid,false,rosterQuery)} kind="department" submitLabel="Save changes">
              <input type="hidden" name="code" value={department.code}/>
              <Field label="Department name"><Input name="name" defaultValue={department.name} required maxLength={60}/></Field>
            </RecordEditForm>
          </DetailSheet>
          <DeleteRecordDialog kind="department" name={department.name} size="sm" action={deleteDepartment.bind(null,wid,department.code,rosterQuery)}
            description="Departments with assigned members or pending invitations must be cleared first."/>
        </div>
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
  const rosterPage = (start:number, count=false) => ctx.db.rpc('staff_directory',{wid},count ? {count:'exact'} : {})
    .select('member_id,email,member_role,display_name,department_code').neq('member_id',member)
    .order('member_id').range(start,start+249)
  const [details,workload,first,departments] = await Promise.all([
    ctx.db.rpc('staff_directory',{wid}).eq('member_id',member).maybeSingle(),
    ownerStaffWorkload(ctx,[member]),
    rosterPage(0,true),
    ctx.db.from('workspace_departments').select('code,name').eq('workspace_id',wid),
  ])
  if (details.error || first.error || departments.error) throw new Error('Staff details could not load.')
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
  const remaining = Math.max(0,(first.count ?? 0)-250)
  const rest = await Promise.all(Array.from({length:Math.ceil(remaining/250)},(_,i)=>rosterPage((i+1)*250)))
  if (rest.some(page=>page.error)) throw new Error('Supervisor options could not load.')
  const departmentNames = new Map(departments.data.map(({code,name})=>[code,name]))
  const candidates = [...first.data,...rest.flatMap(page=>page.data ?? [])].map(candidate=>{
    const department = candidate.department_code
    const role = ctx.roleNames[candidate.member_role as Role]
    return {
      id:candidate.member_id,
      name:candidate.display_name || candidate.email || 'Workspace member',
      detail:department ? role+' · '+(departmentNames.get(department) ?? department) : role,
      searchText:candidate.email ?? undefined,
    }
  }).sort((a,b)=>a.name.localeCompare(b.name))
  const stats = workload.data[0]
  return <>{heading}
    <section className="panel">
      <header className="panel-header"><h2>Profile and workload</h2></header>
      <form action={saveOwnerStaffDetails.bind(null,wid,member,returnQuery)} className="form-grid">
        <Field label="Display name"><Input name="name" defaultValue={name} required maxLength={80}/></Field>
        <Field label="Job title"><Input name="title" defaultValue={stats?.job_title ?? person.job_title} maxLength={100}/></Field>
        <AssigneePicker label="Reports to" name="supervisor" options={candidates} defaultValue={stats?.reports_to ?? ''}
          emptyLabel="No supervisor" placeholder="Search by name, role or department" triggerLabel="Show supervisor options"
          noResults="No matching supervisors"
          description="Choose a teammate at any role level. Task and time approvals still follow workspace permissions."/>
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
