'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { canonicalAppOrigin } from '@/lib/config'
import { inviteCode, invitePath } from '@/lib/invite-continuation'
import { staffRecoveryRecipient } from '@/lib/password-recovery'
import { requestPasswordRecovery } from '@/lib/password-recovery-auth'
import { deleteProfilePhoto } from '@/modules/integrations/cloudinary-avatar'
import { sourceAdmins, workspaceRoles } from './contracts'
import { workspaceFeatureKeys, type WorkspaceFeature } from './features'
import { workspaceViewPath } from './navigation'
import { requireWorkspace, workspaceAccessLevels } from './session'
import { staffMailer } from './staff-email'
import { staffInvitationLink } from './staff-invitation'

const department = z.preprocess(value => value || null, z.string().regex(/^[A-Z][A-Z0-9]{1,7}$/).nullable())
const inviteInput = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  name: z.string().trim().min(1).max(80),
  title: z.string().trim().max(100),
  requested_role: z.enum(workspaceRoles).exclude(['owner']),
  department,
})

type StaffInvitationState = { sent?: string; error?: string; link?: string }
type StaffAccessState = { saved?: true; error?: string }

export async function inviteStaff(wid: string, _previous: StaffInvitationState, form: FormData): Promise<StaffInvitationState> {
  const ctx = await requireWorkspace(wid)
  if (ctx.sectionLevels.staff!=='full' || !sourceAdmins.includes(ctx.role) || !ctx.features.includes('staff')) return { error: 'Staff invitations require workspace admin access.' }
  const input = inviteInput.safeParse(Object.fromEntries(form))
  if (!input.success) return { error: 'Enter a valid name, email, job title, role, and department.' }
  const { email, name, title, requested_role:role, department } = input.data
  if (ctx.role !== 'owner' && (role === 'admin' || role === 'md')) return { error: 'Only a workspace owner can invite someone to this role.' }
  if (role === 'head' && !department) return { error: 'Select a department for the department head.' }
  const sendInvitationEmail = staffMailer()
  const app = canonicalAppOrigin()
  if (!sendInvitationEmail || !app) return { error: 'Invitation email is unavailable. Check the app URL and Supabase Auth configuration.' }

  const { data, error } = await ctx.db.rpc('create_staff_email_invite', {
    wid, invite_email: email, invite_role: role, department: role === 'md' ? null : department, invite_name: name, invite_title: title,
  })
  const code = inviteCode(data)
  if (error?.code === 'PT409') return { error: 'This role was archived. Choose another role.' }
  if (error?.code === '23505') return { error: 'That email already belongs to a workspace member.' }
  if (error?.code === 'PT429') return { error: 'Too many invitations. Wait a minute and try again.' }
  if (error?.code === '23503') return { error: 'Select a department from this workspace.' }
  if (error || !code) return { error: 'The invitation could not be created. Check your access and pending invitations.' }
  const redirectTo = staffInvitationLink(app, code)
  if (!redirectTo) return { error: 'The invitation email destination is unavailable.' }
  const deliveryError = await sendInvitationEmail(email, redirectTo).catch(() => true)
  revalidatePath('/w/'+wid+'/settings/team')
  if (deliveryError) {
    return { error: 'The email could not be sent. Share this one-time invitation link privately, or try sending a new invite in a minute.',
      link: new URL(invitePath('/join', code), redirectTo).href }
  }
  return { sent: email }
}

export async function sendStaffPasswordReset(wid: string, member: string, expectedEmail: string): Promise<{ sent?: string; error?: string }> {
  const ctx = await requireWorkspace(wid)
  const forbidden = 'You cannot send a reset link for this workspace member.'
  if (ctx.sectionLevels.staff!=='full' || !sourceAdmins.includes(ctx.role) || !ctx.features.includes('staff') || !z.uuid().safeParse(member).success || member === ctx.user) {
    return { error: forbidden }
  }

  const directory = await ctx.db.rpc('staff_directory', { wid }).select('member_id,member_role,email').in('member_id', [ctx.user, member])
  if (directory.error) return { error: forbidden }
  const actor = directory.data.find(row => row.member_id === ctx.user)
  const role = z.enum(workspaceRoles).safeParse(actor?.member_role).data
  const target = directory.data.find(row => row.member_id === member) ?? null
  const email = role && staffRecoveryRecipient(role, ctx.user, member, target)
  if (!email) return { error: forbidden }
  if (email !== expectedEmail) return { error: 'This member’s email changed. Reload the page and try again.' }

  const delivery = await requestPasswordRecovery(email)
  if (delivery === 'limited' || delivery === 'cooldown') return { error: 'Too many reset requests. Wait a few minutes and try again.' }
  if (delivery !== 'sent') return { error: 'The password reset email could not be sent. Try again later.' }
  return { sent: email }
}

export async function updateMemberRole(wid: string, _previous: StaffAccessState, form: FormData): Promise<StaffAccessState> {
  const ctx = await requireWorkspace(wid)
  if (ctx.sectionLevels.staff!=='full' || !sourceAdmins.includes(ctx.role) || !ctx.features.includes('staff')) return { error: 'This change requires workspace admin access.' }
  const input = z.object({ member: z.uuid(), requested_role: z.union([z.enum(workspaceRoles),z.uuid()]), department }).safeParse(Object.fromEntries(form))
  if (!input.success) return { error: 'Select a valid role and department.' }
  const { member, requested_role, department: selectedDepartment } = input.data
  if (requested_role === 'head' && !selectedDepartment) return { error: 'Select a department for the department head.' }
  const customRole = z.uuid().safeParse(requested_role)
  if (customRole.success && ctx.role !== 'owner') return { error:'Only workspace owners can assign custom roles.' }

  const { error } = customRole.success
    ? await ctx.db.rpc('assign_workspace_custom_role',{ wid,member,custom_role:customRole.data,department:selectedDepartment })
    : await ctx.db.rpc('update_staff_access',{ wid,member,requested_role,department:requested_role === 'md' ? null : selectedDepartment })
  if (error?.code === '42501') return { error: 'Your role cannot make this change.' }
  if (error?.code === 'PT409') return { error: 'This role was archived. Choose another role.' }
  if (error?.code === 'PT429') return { error: 'Too many access changes. Wait a minute and try again.' }
  if (error && ['23503','23514'].includes(error.code)) return { error: customRole.success
    ? 'Select a role and department from this workspace.' : 'Select a department from this workspace.' }
  if (error) return { error: 'Access could not be saved. Try again.' }
  revalidatePath('/w/'+wid,'layout')
  return { saved: true }
}

type FeatureAccessState = { saved?: true; error?: string }

export async function updateMemberFeatures(wid: string, member: string, _state: FeatureAccessState, form: FormData): Promise<FeatureAccessState> {
  const ctx = await requireWorkspace(wid)
  if (ctx.sectionLevels.staff!=='full' || !sourceAdmins.includes(ctx.role) || !ctx.features.includes('staff') || member === ctx.user) {
    return { error: 'You cannot manage this member’s feature access.' }
  }
  if (!z.uuid().safeParse(member).success) return { error: 'Choose a workspace member.' }

  const overrides: Partial<Record<WorkspaceFeature, boolean>> = {}
  for (const feature of workspaceFeatureKeys) {
    const value = form.get(feature)
    if (value === 'allow' || value === 'block') overrides[feature] = value === 'allow'
    else if (value !== 'default') return { error: 'Select an access setting for each feature.' }
  }
  const levels: Record<string,string> = {}
  if (ctx.role==='owner') {
    for (const feature of workspaceFeatureKeys) {
      const level = form.get(feature+'-level')
      if (level==='default') continue
      const parsed = z.enum(workspaceAccessLevels).safeParse(level)
      if (!parsed.success) return { error:'Choose a valid access level for each section.' }
      levels[feature] = parsed.data
    }
  }
  const actions = Object.fromEntries(Array.from(form.entries())
    .filter(([key]) => key.startsWith('function:'))
    .map(([key, value]) => [key.slice(9), value === 'block']))
  const { error } = ctx.role === 'owner' && Object.keys(actions).length
    ? await ctx.db.rpc('save_staff_function_access', {wid,member,overrides,levels,changes:actions})
    : await ctx.db.rpc('save_staff_section_access',{ wid,member,overrides,...(ctx.role==='owner' && {levels}) })
  if (error?.code === '42501') return { error: 'You cannot manage this member’s feature access.' }
  if (error?.code === 'PT429') return { error: 'Too many access changes. Wait a minute and try again.' }
  if (error) return { error: 'Feature access could not be saved. Try again.' }
  revalidatePath('/w/'+wid,'layout')
  return { saved: true }
}

export async function removeStaffMember(wid: string, member: string, listFilters: string) {
  const ctx = await requireWorkspace(wid)
  if (ctx.sectionLevels[ctx.role==='md'?'team':'staff'] !== 'full' || !(ctx.platformAdmin || ctx.role==='admin' || ctx.role==='md') || !ctx.features.includes(ctx.role==='md'?'team':'staff')
    || !z.uuid().safeParse(member).success || member === ctx.user) return 'You cannot remove this workspace member.'
  const { error } = await ctx.db.rpc('remove_workspace_staff', { wid, member })
  if (error?.code === '42501') return 'You cannot remove this workspace member.'
  if (error?.code === 'PT429') return 'Too many changes. Try again in a minute.'
  if (error?.code === 'PGRST202') return 'Update the database to remove workspace members.'
  if (error) return 'The member could not be removed. Try again.'
  staffChangeSaved(wid,listFilters,'saved')
}

export async function deleteStaffAccount(wid: string, member: string, listFilters: string, _previous: string, form: FormData) {
  const ctx = await requireWorkspace(wid)
  if (ctx.sectionLevels[ctx.role==='md'?'team':'staff'] !== 'full' || !(ctx.platformAdmin || ctx.role==='admin' || ctx.role==='md') || !ctx.features.includes(ctx.role==='md'?'team':'staff')
    || !z.uuid().safeParse(member).success || member === ctx.user) return 'You cannot delete this account.'
  const confirmation = z.string().trim().max(254).pipe(z.email()).safeParse(form.get('confirmation'))
  if (!confirmation.success) return 'Enter the account’s sign-in email to confirm deletion.'
  const { data, error } = await ctx.db.rpc('delete_staff_account', { wid, member, confirmation: confirmation.data })
  if (error?.code === '42501') return 'Your role cannot delete this account.'
  if (error?.code === 'PT403') return 'A Super Admin must delete accounts with access or records in another workspace.'
  if (error?.code === 'PT409') return 'This account has a protected owner or Super Admin role.'
  if (error?.code === '23514') return 'Enter the account’s current sign-in email to confirm deletion.'
  if (error?.code === 'PT429') return 'Too many changes. Try again in a minute.'
  if (error?.code === 'PGRST202') return 'Update the database to delete staff accounts.'
  if (error) {
    console.error('Staff account deletion failed', { code: error.code })
    return 'The account could not be deleted. Try again.'
  }

  const revisions = new Set([data.avatar_revision, data.avatar_cleanup_revision])
  const cleanup = await Promise.allSettled([...revisions].flatMap(value => {
    const revision = z.uuidv4().safeParse(value)
    return revision.success ? [deleteProfilePhoto(member,revision.data)] : []
  }))
  const cleanupFailed = cleanup.some(result => result.status === 'rejected')
  if (cleanupFailed) console.error('Could not remove deleted staff account profile photo')
  staffChangeSaved(wid,listFilters,cleanupFailed ? 'staffAccountDeletedCleanup' : 'staffAccountDeleted')
}

export async function moveStaffMember(wid:string, member:string, listFilters:string, _:string, form:FormData) {
  const ctx=await requireWorkspace(wid)
  const destination=z.uuid().safeParse(form.get('destination'))
  if (!destination.success || !z.uuid().safeParse(member).success) return 'Choose a destination workspace.'
  const { error }=await ctx.db.rpc('move_workspace_member',{wid,member,destination:destination.data})
  if (error?.code==='PT409' || error?.code==='23505') return 'This person already belongs to the destination workspace.'
  if (error?.code==='42501') return 'You need member management access in both workspaces.'
  if (error) return 'The member could not be moved. Try again.'
  revalidatePath('/w/'+destination.data,'layout')
  staffChangeSaved(wid,listFilters,'saved')
}

function staffChangeSaved(wid: string, listFilters: string, notice: string): never {
  const query = new URLSearchParams(listFilters)
  query.delete('page')
  query.set('notice',notice)
  revalidatePath('/w/'+wid,'layout')
  if (query.get('view')==='team') redirect(workspaceViewPath(wid,'team')+'?notice='+notice)
  redirect(workspaceViewPath(wid,'staff')+'?'+query+'#staff-members')
}
