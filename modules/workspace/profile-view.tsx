import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import { z } from 'zod'
import { Field } from '@/components/fields'
import { PageHeading } from '@/components/page-heading'
import { StarRating } from '@/components/star-rating'
import { Submit } from '@/components/submit'
import { buttonVariants } from '@/components/ui/button'
import { cloudinaryConfig } from '@/modules/integrations/cloudinary'
import type { ApplicationDatabase } from '@/lib/database'
import type { Role } from './contracts'
import { memberProfiles } from './member-profiles'
import { workspaceViewName, workspaceViewPath } from './navigation'
import { updateProfile, updateProfilePhoto } from './profile-actions'
import { profileAvatarRevision } from './profile-avatar'
import { ProfileAvatar } from './profile-avatar-image'
import { ProfilePhotoForm } from './profile-photo-form'
import type { requireWorkspace } from './session'
import { workspaceAvatarPhotos } from './workspace-avatar-photos'
import styles from './profile.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
type Progress = ApplicationDatabase['public']['Functions']['workspace_member_progress']['Returns'][number]

async function profileProgress(ctx: Context, member: string) {
  if (!ctx.features.includes('tasks')) return undefined
  const { data, error } = await ctx.db.rpc('workspace_member_progress', { wid: ctx.workspace.id, member }).maybeSingle()
  return error ? null : data
}

function ProfileIdentity({ name, jobTitle, email, role, department, revision, photoUrl, own, platform }: {
  name: string; jobTitle?: string | null; email?: string | null; role: string; department?: string | null
  revision?: string | null; photoUrl?: string; own?: boolean; platform?: boolean
}) {
  const Heading = own ? 'h2' : 'h1'
  return <section className={`panel ${styles.identity}`} aria-labelledby="profile-name">
    <div className={styles.person}>
      <ProfileAvatar initial={name} size={72} revision={revision} photoUrl={photoUrl}/>
      <div className={styles.personText}>
        <Heading id="profile-name"><bdi>{name}</bdi></Heading>
        {jobTitle && <p><bdi>{jobTitle}</bdi></p>}
        {email && email !== name && <p className={styles.email}><bdi>{email}</bdi></p>}
      </div>
    </div>
    <dl className={styles.workspaceDetails}>
      <div><dt>{platform ? 'Platform role' : 'Workspace role'}</dt><dd><bdi>{role}</bdi></dd></div>
      <div><dt>Department</dt><dd><bdi>{department || 'Unassigned'}</bdi></dd></div>
    </dl>
  </section>
}

function ProfileProgress({ progress, tasksPath }: { progress?: Progress | null; tasksPath?: string }) {
  if (progress === undefined) return null
  const total = progress && progress.active + progress.in_review + progress.finished
  return <section className={`panel ${styles.progress}`} aria-labelledby="profile-progress">
    <div className={styles.sectionHeading}>
      <h2 id="profile-progress">Task progress</h2>
      {tasksPath && <Link href={tasksPath} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
        My tasks <ArrowRight aria-hidden="true"/>
      </Link>}
    </div>
    {!progress ? <p className={styles.progressMessage}>Task progress is temporarily unavailable.</p>
      : !total ? <p className={styles.progressMessage}>No assigned tasks yet.</p>
        : <>
          <dl className={styles.progressMetrics}>
            <div><dt>Active</dt><dd>{progress.active}</dd></div>
            <div><dt>In review</dt><dd>{progress.in_review}</dd></div>
            <div><dt>Approved or completed</dt><dd>{progress.finished}</dd></div>
            {progress.rated > 0 && <div><dt>Average rating</dt><dd className={styles.rating}>
              <StarRating rating={Math.round(progress.rating_points / progress.rated * 10) / 10}/>
            </dd></div>}
          </dl>
          <div className={styles.completion}>
            <progress max={total} value={progress.finished} aria-label="Task completion"
              aria-valuetext={`${progress.finished} of ${total} tasks approved or completed`}/>
            <span aria-hidden="true">{progress.finished} of {total} tasks approved or completed</span>
          </div>
        </>}
  </section>
}

async function TeamMemberProfile({ ctx, member, from }: { ctx: Context; member: string; from: unknown }) {
  const data = (await memberProfiles(ctx, [member])).get(member)
  if (!data) notFound()
  const { member_role, display_name, email, job_title, department_name, custom_role_name } = data
  const [photos, progress] = await Promise.all([workspaceAvatarPhotos(ctx, [member]), profileProgress(ctx, member)])
  const destinations = ['team', 'tasks', 'staff'] as const
  const back = destinations.find(view => view === from && ctx.features.includes(view))
    ?? destinations.find(view => ctx.features.includes(view)) ?? 'overview'
  return <div className={styles.profile}>
    <Link className={buttonVariants({ variant: 'ghost', size: 'lg', className: styles.back })}
      href={workspaceViewPath(ctx.workspace.id, back)}>
      <ArrowLeft aria-hidden="true"/> Back to {workspaceViewName(back, ctx.role, ctx.features)}
    </Link>
    <ProfileIdentity name={display_name || email || 'Workspace member'} email={email} jobTitle={job_title}
      role={custom_role_name ?? ctx.roleNames[member_role as Role] ?? member_role}
      department={department_name} photoUrl={photos.get(member)}/>
    <ProfileProgress progress={progress}/>
  </div>
}

export async function Profile({ ctx, member, from }: { ctx: Context; member?: unknown; from?: unknown }) {
  if (member !== undefined && member !== ctx.user) {
    const selected = z.uuid().safeParse(member)
    if (!selected.success) notFound()
    return <TeamMemberProfile ctx={ctx} member={selected.data} from={from}/>
  }
  const [{ data, error }, progress, department, customRole] = await Promise.all([
    ctx.db.auth.getUser(),
    profileProgress(ctx, ctx.user),
    ctx.department ? ctx.db.from('workspace_departments').select('name')
      .eq('workspace_id', ctx.workspace.id).eq('code', ctx.department).maybeSingle() : null,
    ctx.db.rpc('workspace_member_custom_roles', { wid: ctx.workspace.id, member_ids: [ctx.user] }).maybeSingle(),
  ])
  if (error || data.user?.id !== ctx.user) throw new Error('Profile unavailable')
  const { display_name, job_title } = data.user.user_metadata
  const displayName = typeof display_name === 'string' ? display_name : ''
  const jobTitle = typeof job_title === 'string' ? job_title : ''
  const email = data.user.email ?? ctx.email
  const action = updateProfile.bind(null, ctx.workspace.id)
  const photoAction = updateProfilePhoto.bind(null, ctx.workspace.id)
  const revision = profileAvatarRevision(data.user.user_metadata)
  const photoAvailable = Boolean(cloudinaryConfig())
  const role = ctx.platformAdmin ? 'Super Admin' : customRole.data?.name ?? ctx.roleNames[ctx.role]

  return <>
    <PageHeading title="Profile" description="Manage your photo and personal details across workspaces."/>
    <div className={styles.profile}>
      <ProfileIdentity name={displayName.trim() || email} jobTitle={jobTitle} role={role}
        department={department?.data?.name ?? ctx.department} revision={revision} own platform={ctx.platformAdmin}/>
      <ProfileProgress progress={progress} tasksPath={ctx.features.includes('tasks')
        ? workspaceViewPath(ctx.workspace.id, 'tasks') + '?mine=1' : undefined}/>
      <div className={styles.settings}>
        <section className={`panel ${styles.settingsPanel}`} aria-labelledby="profile-details">
          <h2 id="profile-details">Personal details</h2>
          <form action={action} className={styles.detailsForm}>
            <Field label="Display name"><input name="display_name" autoComplete="name" maxLength={80} defaultValue={displayName}/></Field>
            <Field label="Job title"><input name="job_title" autoComplete="organization-title" maxLength={100} defaultValue={jobTitle}/></Field>
            <Field label="Sign-in email"><input readOnly value={email}/></Field>
            <div><Submit>Save profile</Submit></div>
          </form>
        </section>
        <section className={`panel ${styles.settingsPanel}`} aria-labelledby="profile-photo">
          <h2 id="profile-photo">Profile photo</h2>
          {photoAvailable ? <>
            <ProfilePhotoForm key={revision ?? 'no-photo'} action={photoAction} replacing={Boolean(revision)}/>
            {revision && <form action={photoAction} className={styles.removePhoto}>
              <input type="hidden" name="intent" value="remove"/>
              <Submit secondary>Remove photo</Submit>
            </form>}
          </> : <p className={styles.progressMessage}>Photo storage is unavailable. Contact your administrator.</p>}
        </section>
      </div>
      <section className={`panel ${styles.account}`} aria-labelledby="account-settings">
        <h2 id="account-settings">Account settings</h2>
        <div className="form-actions">
          <Link className={buttonVariants({ variant: 'outline', size: 'lg' })}
            href={'/settings/account/password?workspace=' + ctx.workspace.id}>Change password</Link>
          <Link className={buttonVariants({ variant: 'destructive', size: 'lg' })}
            href={'/w/' + ctx.workspace.id + '/settings/account/delete'}>Delete my account</Link>
        </div>
      </section>
    </div>
  </>
}
