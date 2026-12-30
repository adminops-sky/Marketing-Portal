import type { ReactNode } from 'react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { managesRole, sourceAdmins, type Role } from './contracts'
import { memberProfilePath, memberProfiles } from './member-profiles'
import { workspaceViewName, workspaceViewPath } from './navigation'
import { PresenceStatus } from './presence'
import { ProfileAvatar } from './profile-avatar-image'
import { reportingLines } from './reporting-lines'
import type { requireWorkspace } from './session'
import { staffCrm } from './staff-crm'
import { workspaceAvatarPhotos } from './workspace-avatar-photos'
import styles from './profile.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

/** Whether this person may change the role and permissions of that member. */
export function mayEditMember(ctx:Context, member:string, role:string) {
  return ctx.features.includes('staff') && ctx.sectionLevels.staff==='full' && member!==ctx.user
    && !['owner','super_admin'].includes(role) && sourceAdmins.includes(ctx.role) && managesRole(ctx.role,role as Role)
}

export function RecordIdentity({ name, jobTitle, email, facts, avatar, own, status }: {
  name:string; jobTitle?:string|null; email?:string|null; facts:[string,ReactNode][]; avatar:ReactNode; own?:boolean; status?:ReactNode
}) {
  const Heading = own ? 'h2' : 'h1'
  return <div className={styles.identity}>
    <div className={styles.person}>
      {avatar}
      <div className={styles.personText}>
        <Heading id="profile-name"><bdi>{name}</bdi></Heading>
        {jobTitle && <p><bdi>{jobTitle}</bdi></p>}
        {email && email !== name && <p className={styles.email}><bdi dir="ltr">{email}</bdi></p>}
        {status}
      </div>
    </div>
    <dl className={styles.workspaceDetails}>
      {facts.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  </div>
}

type Page = 'profile' | 'details' | 'access'

/** The same header on every page about one person: who they are, and the pages this viewer may open.
    `list` is the query of the staff list the viewer came from. */
export async function MemberRecord({ ctx, member, page, list = '', from = 'staff' }: {
  ctx:Context; member:string; page:Page; list?:string; from?:Parameters<typeof memberProfilePath>[2]
}) {
  const manages = ctx.features.includes('staff') && sourceAdmins.includes(ctx.role)
  const [profiles, photos, lines, crm] = await Promise.all([
    memberProfiles(ctx,[member]), workspaceAvatarPhotos(ctx,[member]), reportingLines(ctx,[member]), manages ? staffCrm(ctx) : null,
  ])
  const person = profiles.get(member)
  if (!person) notFound()
  const platform = person.member_role==='super_admin'
  const name = person.display_name || person.email || 'Workspace member'
  const staff = workspaceViewPath(ctx.workspace.id,'staff')
  const open = (view:string) => staff+'?'+new URLSearchParams([...new URLSearchParams(list),[view,member]])
  const pages:[Page,string,string][] = manages ? [
    ['profile','Profile',memberProfilePath(ctx.workspace.id,member,'staff',list)],
    ...(ctx.role==='owner' ? [['details','Details',open('details')] satisfies [Page,string,string]] : []),
    ...(mayEditMember(ctx,member,person.member_role) || crm?.roster?.has(member) ? [['access','Access',open('access')] satisfies [Page,string,string]] : []),
  ] : []
  const back = workspaceViewPath(ctx.workspace.id,from)+(from==='staff' && list ? '?'+list : '')
  return <>
    <Link className={buttonVariants({variant:'ghost',size:'lg',className:styles.back})} href={back}>
      <ArrowLeft aria-hidden="true"/> Back to {workspaceViewName(from,ctx.role,ctx.features)}
    </Link>
    <section className={'panel '+styles.header} aria-labelledby="profile-name">
      <RecordIdentity name={name} jobTitle={person.job_title} email={person.email}
        avatar={<ProfileAvatar initial={name} size={56} photoUrl={photos.get(member)}/>} status={<PresenceStatus member={member}/>}
        facts={[
          [platform ? 'Platform role' : 'Workspace role',<bdi key="role">{platform ? 'Super Admin' : person.custom_role_name ?? ctx.roleNames[person.member_role as Role] ?? person.member_role}</bdi>],
          ['Department',<bdi key="department">{person.department_name || 'Unassigned'}</bdi>],
          ...(lines?.has(member) ? [['Reports to',<bdi key="line">{lines.get(member)}</bdi>] satisfies [string,ReactNode]] : []),
        ]}/>
      {pages.length>1 && <nav aria-label={'Pages about '+name} className={styles.pages}>
        {pages.map(([key,label,href])=><Link key={key} href={href} prefetch={false} aria-current={key===page ? 'page' : undefined}>{label}</Link>)}
      </nav>}
    </section>
  </>
}
