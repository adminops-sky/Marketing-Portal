import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, Pencil, Plus } from 'lucide-react'
import { z } from 'zod'
import { Brand } from '@/components/brand'
import { Field, Notice } from '@/components/fields'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { buttonVariants } from '@/components/ui/button'
import { formatPortalTime } from '@/lib/portal-time'
import { authenticated } from '@/lib/supabase'
import { NotificationCenter } from '@/modules/notifications/notification-center'
import type { ApplicationDatabase } from '@/lib/database'
import { RecordEditForm, RecordRemovalDialog } from '@/modules/workspace/record-controls'
import { hasPlatformAccess, requireWorkspace } from '@/modules/workspace/session'
import { createPlatformUser, removePlatformUser, savePlatformUser } from './actions'
import styles from '../platform.module.css'

export const metadata={title:'Manage users'}
const pageSize=30
type UserRow=ApplicationDatabase['public']['Functions']['platform_user_accounts']['Returns'][number]

export default async function PlatformUsers({searchParams}:{
  searchParams:Promise<{workspace?:string|string[];edit?:string|string[];create?:string;page?:string;notice?:string}>
}) {
  const query=await searchParams
  const workspace=z.uuid().safeParse(query.workspace).data
  if (query.workspace!==undefined && !workspace) notFound()
  const wid=workspace ?? null
  const [{db,user}, superAdmin, ctx]=await Promise.all([
    authenticated(),hasPlatformAccess(),workspace ? requireWorkspace(workspace) : null,
  ])
  if ((!ctx && !superAdmin) || (ctx && (!ctx.features.includes('staff') || (!superAdmin && ctx.role!=='admin')))) notFound()
  const canManage=!ctx || ctx.sectionLevels.staff==='full'
  const page=/^[1-9][0-9]{0,4}$/.test(query.page ?? '')?Number(query.page):1
  const editing=z.uuid().safeParse(query.edit).data
  if (query.edit!==undefined && (!editing || !canManage)) notFound()
  const creating=query.create==='1'
  if (creating && !canManage) notFound()
  const [list, target, departments]=await Promise.all([
    db.rpc('platform_user_accounts',{wid},{count:'exact'}).order('created_at',{ascending:false}).order('member_id')
      .range((page-1)*pageSize,page*pageSize-1),
    editing ? db.rpc('platform_user_accounts',{wid}).eq('member_id',editing).maybeSingle() : null,
    ctx ? db.from('workspace_departments').select('code,name').eq('workspace_id',ctx.workspace.id).order('name') : null,
  ])
  if (list.error?.code==='42501' || list.error?.code==='PGRST103') notFound()
  if (target && !target.data?.editable) notFound()

  function path(values:Record<string,string>={}) {
    const params=new URLSearchParams(values)
    if (workspace) params.set('workspace',workspace)
    return '/platform/users'+(params.size?'?'+params:'')
  }

  const availableRoles=ctx?.builtinRoles.filter(option=>option.code!=='owner' && (superAdmin || !['admin','md'].includes(option.code))) ?? []
  const departmentRows=departments?.data ?? []
  const departmentNames=new Map(departmentRows.map(item=>[item.code,item.name]))
  const person=target?.data
  const roleOptions=availableRoles.filter(option=>!option.archived || option.code===person?.member_role)
    .map(option=>({value:option.code,label:option.name}))
  const title=ctx ? ctx.workspace.name+' users' : 'Super Admin accounts'

  function roleName(row:UserRow) {
    return row.member_role==='super_admin' ? 'Super Admin'
      : row.custom_role_name ?? availableRoles.find(option=>option.code===row.member_role)?.name
        ?? ctx?.builtinRoles.find(option=>option.code===row.member_role)?.name ?? row.member_role
  }

  return <main className={styles.page}>
    <header className={styles.header}>
      <Brand/>
      <div className={styles.headerActions}>
        <NotificationCenter/>
        <Link className={buttonVariants({variant:'ghost'})} href="/platform"><ArrowLeft aria-hidden="true"/>Back to platform</Link>
      </div>
    </header>
    <div className={styles.heading}>
      <div>
        <h1><bdi>{title}</bdi></h1>
        <p>{ctx ? 'Create accounts and manage staff details in this workspace.' : 'Manage accounts that can administer all workspaces.'}</p>
      </div>
      {canManage && !creating && !editing && <Link href={path({create:'1'})} className={buttonVariants()}>
        <Plus aria-hidden="true"/>{ctx?'Create user':'Create Super Admin'}
      </Link>}
    </div>
    <Notice code={query.notice}/>
    {(creating || person) && <section className={styles.directory} aria-labelledby="account-form-heading">
      <header className={styles.directoryHeader}>
        <h2 id="account-form-heading">{person?'Edit account':ctx?'Create user':'Create Super Admin'}</h2>
        <Link href={path()} className={buttonVariants({variant:'ghost'})}>Cancel</Link>
      </header>
      <div className={styles.userEditor}>
        <RecordEditForm kind="account" submitLabel={person?'Save changes':'Create account'}
          action={person ? savePlatformUser.bind(null,wid,person.member_id) : createPlatformUser.bind(null,wid)}>
          <Field label="Display name"><Input name="name" autoComplete="off" required maxLength={80} defaultValue={person?.display_name}/></Field>
          <Field label="Job title"><Input name="title" autoComplete="off" maxLength={100} defaultValue={person?.job_title}/></Field>
          {person ? person.email && <Field label="Sign-in email"><Input value={person.email} readOnly type="email"/></Field> : <>
            <Field label="Sign-in email"><Input name="email" autoComplete="off" type="email" required maxLength={254}/></Field>
            <Field label="Initial password"><Input name="password" autoComplete="new-password" type="password" required minLength={8} maxLength={128}
              aria-describedby="initial-password-help"/></Field>
            <p className={styles.formHelp} id="initial-password-help">Use at least 8 characters and share the password privately. The user can change it after signing in.</p>
          </>}
          {ctx && !person?.custom_role_name && roleOptions.length>0 && <>
            <FormSelect label="Workspace role" name="role" required options={roleOptions}
              defaultValue={person?.member_role ?? (roleOptions.some(option=>option.value==='member')?'member':roleOptions[0].value)}/>
            <FormSelect label="Department" name="department" defaultValue={person?.department_code ?? ''}
              options={[{value:'',label:'Unassigned'},...departmentRows.map(item=>({value:item.code,label:item.name}))]}/>
          </>}
          {person?.custom_role_name && <p className={styles.formHelp}>This account uses the <bdi>{person.custom_role_name}</bdi> custom role. Manage its role in Staff management.</p>}
          {ctx && !superAdmin && !person && <p className={styles.formHelp}>After creating this account, approve it on the platform to let the user sign in.</p>}
        </RecordEditForm>
      </div>
    </section>}
    <section className={styles.directory} aria-labelledby="users-heading">
      <header className={styles.directoryHeader}>
        <h2 id="users-heading">Accounts</h2>
        {!list.error && <span>{list.count ?? 0} total</span>}
      </header>
      {list.error ? <p className={styles.empty} role="alert">Accounts could not load. Refresh to try again.</p> :
        list.data.length ? <ul className={styles.list}>
          {list.data.map(row=>{
            const name=row.display_name || row.email || 'User'
            return <li key={row.member_id} className={styles.userRow}>
              <div className={styles.userIdentity}>
                <strong><bdi>{name}</bdi></strong>
                {row.member_id===user && <span className={styles.selfLabel}>You</span>}
                {row.email && row.email!==name && <small><bdi>{row.email}</bdi></small>}
                {row.job_title && <small><bdi>{row.job_title}</bdi></small>}
              </div>
              <div className={styles.userAccess}>
                <strong><bdi>{roleName(row)}</bdi></strong>
                {row.department_code && <small><bdi>{departmentNames.get(row.department_code) ?? row.department_code}</bdi></small>}
                {row.approval_pending ? <small className={styles.pending}>Awaiting approval</small>
                  : <small>Created <time dateTime={row.created_at}>{formatPortalTime(row.created_at)}</time></small>}
              </div>
              {(row.editable || (row.deletable && row.email)) && <div className={styles.userActions}>
                {row.editable && <Link href={path({edit:row.member_id})} className={buttonVariants({variant:'outline',size:'sm'})}
                  aria-label={'Edit '+name}><Pencil aria-hidden="true"/>Edit</Link>}
                {row.deletable && row.email && <RecordRemovalDialog label="Delete account" accessibleLabel={'Delete '+name}
                  size="sm" pendingLabel="Deleting…" confirmationEmail={row.email} action={removePlatformUser.bind(null,wid,row.member_id)}
                  description={<>Permanently delete the sign-in and profile for <strong><bdi>{name}</bdi></strong>? Shared work is kept.</>}/>}
              </div>}
            </li>
          })}
        </ul> : <p className={styles.empty}>No accounts to show.</p>}
      {(page>1 || (list.count ?? 0)>page*pageSize) && <nav className={styles.pagination} aria-label="Account pages">
        {page>1 && <Link className={buttonVariants({variant:'outline'})} href={path({page:String(page-1)})}>Previous</Link>}
        {(list.count ?? 0)>page*pageSize && <Link className={buttonVariants({variant:'outline'})} href={path({page:String(page+1)})}>Next</Link>}
      </nav>}
    </section>
  </main>
}
