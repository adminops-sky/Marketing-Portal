import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowRight } from 'lucide-react'
import { z } from 'zod'
import { Field } from '@/components/fields'
import { PageHeading } from '@/components/page-heading'
import { StarRating } from '@/components/star-rating'
import { Submit } from '@/components/submit'
import { buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { cloudinaryConfig } from '@/modules/integrations/cloudinary'
import type { ApplicationDatabase } from '@/lib/database'
import { taskOperators } from './contracts'
import { staffListQuery } from './member-profiles'
import { MemberRecord, RecordIdentity } from './member-record'
import { workspaceViewPath } from './navigation'
import { reportingLines } from './reporting-lines'
import { updateProfile, updateProfilePhoto } from './profile-actions'
import { profileAvatarRevision } from './profile-avatar'
import { ProfileAvatar } from './profile-avatar-image'
import { ProfilePhotoEditor } from './profile-photo-form'
import { canAdministerAccounts, type requireWorkspace } from './session'
import styles from './profile.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
type Query = Record<string, string | string[] | undefined>
type Progress = ApplicationDatabase['public']['Functions']['workspace_member_progress']['Returns'][number]

async function profileProgress(ctx: Context, member: string) {
  if (!ctx.features.includes('tasks')) return undefined
  const { data, error } = await ctx.db.rpc('workspace_member_progress', { wid: ctx.workspace.id, member }).maybeSingle()
  return error ? null : data
}

async function ProfileProgress({ progress: loading, tasksPath, tasksLabel = 'My tasks' }: {
  progress: ReturnType<typeof profileProgress> | Progress | null | undefined; tasksPath?: string; tasksLabel?: string
}) {
  const progress = await loading
  if (progress === undefined) return null
  const total = progress && progress.active + progress.in_review + progress.finished
  return <section className={`panel ${styles.progress}`} aria-labelledby="profile-progress">
    <div className={styles.sectionHeading}>
      <h2 id="profile-progress">Task progress</h2>
      {tasksPath && <Link href={tasksPath} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
        {tasksLabel} <ArrowRight aria-hidden="true"/>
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
            <Progress max={total} value={progress.finished} aria-label="Task completion"
              aria-valuetext={`${progress.finished} of ${total} tasks approved or completed`}/>
            <span aria-hidden="true">{progress.finished} of {total} tasks approved or completed</span>
          </div>
        </>}
  </section>
}

async function ProfileHours({ ctx, member }: { ctx: Context; member: string }) {
  if (!ctx.features.includes('time')) return null
  const { data, error } = await ctx.db.rpc('workspace_member_monthly_hours', {
    wid: ctx.workspace.id, member,
  }).maybeSingle()
  if (!error && !data) return null
  const hours = (seconds: number) => (seconds / 3600).toLocaleString('en', { maximumFractionDigits: 1 }) + ' h'
  return <section className={`panel ${styles.progress}`} aria-labelledby="profile-hours">
    <div className={styles.sectionHeading}><h2 id="profile-hours">Hours this month</h2></div>
    {error || !data ? <p className={styles.progressMessage}>Tracked hours are temporarily unavailable.</p>
      : <dl className={styles.progressMetrics}>
        <div><dt>Logged hours</dt><dd>{hours(data.seconds)}</dd></div>
        {ctx.features.includes('tasks') && <div><dt>Hours on tasks</dt><dd>{hours(data.task_seconds)}</dd></div>}
        {data.monthly_target !== null && <div><dt>Monthly target</dt><dd>{data.monthly_target} h</dd></div>}
      </dl>}
  </section>
}

function TeamMemberProfile({ ctx, member, query }: { ctx: Context; member: string; query: Query }) {
  const from = query.from
  const destinations = ['team', 'tasks', 'staff'] as const
  const back = from === 'overview' ? 'overview' : destinations.find(view => view === from && ctx.features.includes(view))
    ?? destinations.find(view => ctx.features.includes(view)) ?? 'overview'
  return <>
    <MemberRecord ctx={ctx} member={member} page="profile" from={back} list={back === 'staff' ? staffListQuery(query) : ''}/>
    <div className={styles.pair}>
      <ProfileHours ctx={ctx} member={member}/>
      <ProfileProgress progress={profileProgress(ctx, member)} tasksLabel="Assigned tasks" tasksPath={ctx.features.includes('tasks') && taskOperators.includes(ctx.role)
        ? workspaceViewPath(ctx.workspace.id, 'tasks') + '?person=' + member : undefined}/>
    </div>
  </>
}

export async function Profile({ ctx, query }: { ctx: Context; query: Query }) {
  if (query.member !== undefined && query.member !== ctx.user) {
    const selected = z.uuid().safeParse(query.member)
    if (!selected.success) notFound()
    return <TeamMemberProfile ctx={ctx} member={selected.data} query={query}/>
  }
  const [{ data, error }, membership, progress, department, customRole, lines] = await Promise.all([
    ctx.db.auth.getUser(),
    ctx.db.from('workspace_members').select('job_title').eq('workspace_id', ctx.workspace.id).eq('user_id', ctx.user).maybeSingle(),
    profileProgress(ctx, ctx.user),
    ctx.department ? ctx.db.from('workspace_departments').select('name')
      .eq('workspace_id', ctx.workspace.id).eq('code', ctx.department).maybeSingle() : null,
    ctx.db.rpc('workspace_member_custom_roles', { wid: ctx.workspace.id, member_ids: [ctx.user] }).maybeSingle(),
    ctx.platformAdmin ? null : reportingLines(ctx, [ctx.user]),
  ])
  if (error || data.user?.id !== ctx.user) throw new Error('Profile unavailable')
  // What colleagues see. Somebody without a title in this workspace is shown with the one of the account.
  const accountTitle: unknown = data.user.user_metadata.job_title
  const jobTitle = membership.data?.job_title || (typeof accountTitle === 'string' ? accountTitle : '')
  const email = data.user.email ?? ctx.email
  const action = updateProfile.bind(null, ctx.workspace.id)
  const photoAction = updateProfilePhoto.bind(null, ctx.workspace.id)
  const revision = profileAvatarRevision(data.user.user_metadata)
  const photoAvailable = Boolean(cloudinaryConfig())
  const role = ctx.platformAdmin ? 'Super Admin' : customRole.data?.name ?? ctx.roleNames[ctx.role]

  return <>
    <PageHeading title="Profile" description="Manage your photo and name across workspaces."/>
    <div className={styles.profile}>
      <div className="panel">
        <RecordIdentity own name={ctx.displayName || email} jobTitle={jobTitle} email={email}
          avatar={<ProfileAvatar initial={ctx.displayName || email} revision={revision} size={72}/>}
          facts={[
            [ctx.platformAdmin ? 'Platform role' : 'Workspace role', <bdi key="role">{role}</bdi>],
            ['Department', <bdi key="department">{department?.data?.name ?? ctx.department ?? 'Unassigned'}</bdi>],
            ['Reports to', <bdi key="line">{ctx.platformAdmin ? 'Platform level' : lines?.get(ctx.user) ?? 'Unavailable'}</bdi>],
          ]}/>
        <ProfilePhotoEditor key={revision ?? 'no-photo'} action={photoAction} replacing={Boolean(revision)} available={photoAvailable}/>
      </div>
      <section className={`panel ${styles.settingsPanel}`} aria-labelledby="profile-details">
          <h2 id="profile-details">Personal details</h2>
          <form action={action} className={styles.detailsForm}>
            <Field label="Display name"><Input name="display_name" autoComplete="name" required maxLength={80} defaultValue={ctx.displayName}/></Field>
            {membership.data && <p className="text-sm text-muted-foreground">Job titles are set in Staff management.</p>}
            <div><Submit>Save profile</Submit></div>
          </form>
      </section>
      <ProfileHours ctx={ctx} member={ctx.user}/>
      <ProfileProgress progress={progress} tasksPath={ctx.features.includes('tasks')
        ? workspaceViewPath(ctx.workspace.id, 'tasks') + '?mine=1' : undefined}/>
      <section className={`panel ${styles.account}`} aria-labelledby="account-settings">
        <h2 id="account-settings">Account settings</h2>
        <div className="form-actions">
          <Link className={buttonVariants({ variant: 'outline', size: 'lg' })}
            href={'/settings/account/password?workspace=' + ctx.workspace.id}>Change password</Link>
          {await canAdministerAccounts() && <Link className={buttonVariants({ variant: 'destructive', size: 'lg' })}
            href={'/w/' + ctx.workspace.id + '/settings/account/delete'}>Delete my account</Link>}
        </div>
      </section>
    </div>
  </>
}
