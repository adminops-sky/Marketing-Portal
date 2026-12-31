'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { authenticated } from '@/lib/supabase'
import { envelope } from '@/modules/notifications/delivery-policy'
import { invitationDeliveryKey } from '@/modules/notifications/delivery-config'
import { canonicalAppOrigin } from '@/lib/config'
import { inviteCode, invitePath } from '@/lib/invite-continuation'
import { staffRecoveryRecipient } from '@/lib/password-recovery'
import { requestPasswordRecovery } from '@/lib/password-recovery-auth'
import { deleteProfilePhoto } from '@/modules/integrations/cloudinary-avatar'
import { roleHasNoDepartment, sourceAdmins, workspaceRoles } from './contracts'
import { workspaceFeatureKeys, type WorkspaceFeature } from './features'
import { workspaceViewPath } from './navigation'
import { hasPlatformAccess, requireWorkspace, workspaceAccessLevels } from './session'
import { staffInvitationAvailability, staffMailer } from './staff-email'
import { invitationDeliveryResult, inviteCreationError, staffInvitationLink } from './staff-invitation'

const department = z.preprocess(value => value || null, z.string().regex(/^[A-Z][A-Z0-9]{1,7}$/).nullable())
const inviteInput = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  // It becomes the display name of the account.
  name: z.string().trim().min(1).max(80),
  title: z.string().trim().max(100).default(''),
  delivery:z.enum(['code','email']).default('email'),
  requested_role: z.union([z.enum(workspaceRoles).exclude(['owner']),z.literal('super_admin')]),
  supervisor:z.preprocess(value=>value || null,z.uuid().nullable()),
  department,
})

export type StaffInvitationState = { code?: string; sent?: string; queued?: string | true; error?: string; link?: string; to?: string }
type StaffAccessState = { saved?: true; error?: string }

export async function inviteStaff(wid: string, _previous: StaffInvitationState, form: FormData): Promise<StaffInvitationState> {
  const ctx = await requireWorkspace(wid)
  const section = ctx.role==='md' ? 'team' : 'staff'
  if (ctx.sectionLevels[section]!=='full' || (!sourceAdmins.includes(ctx.role) && ctx.role!=='md') || !ctx.features.includes(section))
    return { error: 'Staff invitations require workspace management access.' }
  const input = inviteInput.safeParse(Object.fromEntries(form))
  if (!input.success) return { error: 'Enter a valid name, email, job title, role, and department.' }
  const { email, name, title, requested_role:role, department, supervisor } = input.data
  if (role==='super_admin' && !ctx.platformAdmin) return { error:'Only a Super Admin can invite another Super Admin.' }
  if (department && roleHasNoDepartment(role)) return { error: 'This role cannot have a department.' }
  if (role === 'head' && !department) return { error: 'Select a department for the department head.' }
  const send = input.data.delivery==='email'

  const request = { wid, invite_email:email, invite_role:role, department, invite_name:name, invite_title:title, supervisor, send_email:send }
  const groups = z.record(z.uuid(),z.number().int().positive()).safeParse(Object.fromEntries(form.getAll('group').map(value=>{
    const [id,revision] = String(value).split('/')
    return [id,Number(revision)]
  })))
  if (!groups.success) return {error:'Refresh and choose current permission groups.'}
  const grouped = Object.keys(groups.data).length>0
  if (grouped && (!sourceAdmins.includes(ctx.role) || role==='super_admin')) return {error:'You cannot assign groups to this invitation.'}
  const { data, error } = grouped
    ? await ctx.db.rpc('issue_group_invitation',{...request,selection:groups.data})
    : await ctx.db.rpc('issue_staff_invitation',request)
  if (grouped && error?.code==='PT409') return {error:'A group or role changed. Refresh before inviting this person.'}
  const code = inviteCode(data)
  if (error || !code) {
    if (!error || !['PT409','23505','PT429','23503','42501','PGRST202','42883','23514'].includes(error.code))
      console.warn('Staff invitation could not be issued',{code:error?.code ?? 'invalid_response'})
    return {error:inviteCreationError(error?.code)}
  }
  revalidatePath('/w/'+wid+'/settings/team')
  revalidatePath('/w/'+wid+'/team')
  revalidatePath('/platform')
  revalidatePath('/platform/users')
  const app = canonicalAppOrigin()
  const link = app ? new URL(invitePath('/join',code),app).href : undefined
  if (!send) return link ? {code,link,to:email} : {error:'Invitation saved, but the portal URL is unavailable. Contact your administrator.'}
  return {...await deliverStaffSetup(ctx,code,link,email),to:email}
}

async function deliverStaffSetup(ctx: Awaited<ReturnType<typeof requireWorkspace>>, code: string, link?: string, recipient?: string): Promise<StaffInvitationState> {
  const key = invitationDeliveryKey()
  if (key) {
    const queued = await ctx.db.rpc('enqueue_staff_invitation_delivery',{
      wid:ctx.workspace.id, invite_code:code, sealed:envelope(code,key).sealed,
    })
    if (!queued.error || !['PGRST202','42883'].includes(queued.error.code)) {
      return queued.data ? {queued:recipient ?? true} : {error:'Invitation saved. Email could not be queued. Retry from user management.',link}
    }
  }
  const reserved = await ctx.db.rpc('reserve_staff_invitation_delivery',{wid:ctx.workspace.id,invite_code:code})
  const attempt = reserved.data?.[0]
  const legacy = recipient && reserved.error && ['PGRST202','42883'].includes(reserved.error.code)
    && await staffInvitationAvailability(code)==='active'
  const to = attempt?.recipient ?? (legacy ? recipient : undefined)
  if (!to) return { error:'Invitation saved. Email delivery could not start. Use the setup link or retry from user management.', link }
  const mail = staffMailer()
  const redirectTo = staffInvitationLink(canonicalAppOrigin() ?? undefined,code)
  const provider = mail && redirectTo ? await mail(to,redirectTo).catch(() => ({status:0})) : {status:503}
  const status = invitationDeliveryResult(provider)
  if (attempt) {
    const finish = await ctx.db.rpc('finish_staff_invitation_delivery',{delivery:attempt.delivery_id,result:status})
    if (finish.error) console.warn('Invitation delivery status could not be recorded',{code:finish.error.code})
  }
  if (status==='accepted') return { sent:to }
  return { error:status==='rate_limited'
    ? 'Invitation saved. The email service is limiting sends. Retry from user management in a few minutes.'
    : 'Invitation saved. Email delivery failed. Retry from user management.', link }
}

/** Gives an open invitation a new code. The old link stops working. An emailed one lives for one hour, like the sign-in link in the email. */
async function renewInvitation(wid: string, target: string, send_email: boolean): Promise<{ctx:Awaited<ReturnType<typeof requireWorkspace>>;code:string} | {error:string}> {
  if (!z.uuid().safeParse(wid).success || !z.uuid().safeParse(target).success) return {error:'Refresh the invitation list and try again.'}
  const ctx = await requireWorkspace(wid)
  const rotated = await ctx.db.rpc('rotate_staff_setup_invitation',{wid,target,send_email})
  if (rotated.error && ['PGRST202','42883'].includes(rotated.error.code))
    return {error:'Resending from this list requires a database update. Create a new invitation if you still manage this membership.'}
  if (rotated.error?.code==='PT409') return {error:'A newer invitation is active. Resend it from the invitation list.'}
  if (rotated.error?.code==='PT429') return {error:'Wait a few minutes before sending another setup link.'}
  const code = inviteCode(rotated.data)
  if (!code) return {error:'This invitation is unavailable or outside your access.'}
  revalidatePath('/w/'+wid,'layout')
  revalidatePath('/platform/users')
  return {ctx,code}
}

export async function resendStaffInvitation(wid: string, target: string): Promise<StaffInvitationState> {
  const renewed = await renewInvitation(wid,target,true)
  // The old code is gone from here on, so an empty link takes a private one off the screen.
  return 'error' in renewed ? renewed : {...await deliverStaffSetup(renewed.ctx,renewed.code),link:''}
}

export async function newInvitationLink(wid: string, target: string): Promise<StaffInvitationState> {
  const app = canonicalAppOrigin()
  if (!app) return {error:'The portal address is not set up. The previous link is unchanged.'}
  const renewed = await renewInvitation(wid,target,false)
  return 'error' in renewed ? renewed : {link:new URL(invitePath('/join',renewed.code),app).href}
}

export async function saveInvitationSupervisor(wid:string,email:string,expires:string,_previous:string,form:FormData) {
  const {db,role,sectionLevels}=await requireWorkspace(wid)
  if (!sourceAdmins.includes(role) || sectionLevels.staff!=='full') return 'Reporting changes require full Staff access.'
  const input=inviteInput.shape.supervisor.safeParse(form.get('supervisor'))
  if (!input.success || !z.email().safeParse(email).success || !z.iso.datetime({offset:true}).safeParse(expires).success)
    return 'Choose an eligible manager.'
  const {error}=await db.rpc('set_invitation_supervisor',{wid,invite_email:email,supervisor:input.data,expected_expiry:expires})
  if (error) return error.code==='23503'?'Choose an eligible manager from this workspace.':'This invitation could not be updated. Refresh and try again.'
  revalidatePath('/w/'+wid+'/settings/team')
  return 'Saved'
}

export async function sendStaffPasswordReset(wid: string, member: string, expectedEmail: string): Promise<{ sent?: string; error?: string }> {
  const ctx = await requireWorkspace(wid)
  const forbidden = 'You cannot send a reset link for this workspace member.'
  if (ctx.sectionLevels.staff!=='full' || !sourceAdmins.includes(ctx.role) || !ctx.features.includes('staff') || !z.uuid().safeParse(member).success || member === ctx.user) {
    return { error: forbidden }
  }

  const {data:target,error} = await ctx.db.rpc('workspace_member_profiles',{wid,member_ids:[member]}).maybeSingle()
  if (error) return { error: forbidden }
  const email = staffRecoveryRecipient(ctx.role, ctx.user, member, target)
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
  const input = z.object({ member: z.uuid(), requested_role: z.union([z.enum(workspaceRoles),z.literal('super_admin'),z.uuid()]), department }).safeParse(Object.fromEntries(form))
  if (!input.success) return { error: 'Select a valid role and department.' }
  const { member, requested_role, department: selectedDepartment } = input.data
  if (requested_role === 'super_admin' && (!ctx.platformAdmin || member===ctx.user)) return { error:'Only another Super Admin can grant platform access.' }
  if (selectedDepartment && roleHasNoDepartment(requested_role)) return { error: 'This role cannot have a department.' }
  if (requested_role === 'head' && !selectedDepartment) return { error: 'Select a department for the department head.' }
  const customRole = z.uuid().safeParse(requested_role)

  const { error } = customRole.success
    ? await ctx.db.rpc('assign_workspace_custom_role',{ wid,member,custom_role:customRole.data,department:selectedDepartment })
    : await ctx.db.rpc('update_staff_access',{ wid,member,requested_role,department:selectedDepartment })
  if (error?.code === '42501') return { error: 'Your role cannot make this change.' }
  if (error?.code === 'PT403') return { error: 'This person has not finished setting up their account, so they cannot be an Owner yet.' }
  if (error?.code === 'PT409') return { error: 'This role was archived. Choose another role.' }
  if (error?.code === 'PT412') return { error: 'A workspace needs an Owner. Make somebody else an Owner first.' }
  if (error?.code === 'PT429') return { error: 'Too many access changes. Wait a minute and try again.' }
  if (error && ['23503','23514'].includes(error.code)) return { error: customRole.success
    ? 'Select a role and department from this workspace.' : 'Select a department from this workspace.' }
  if (error) return { error: 'Access could not be saved. Try again.' }
  revalidatePath('/w/'+wid,'layout')
  revalidatePath('/platform','layout')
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
  for (const feature of workspaceFeatureKeys) {
    const level = form.get(feature+'-level')
    if (level==='default') continue
    const parsed = z.enum(workspaceAccessLevels).safeParse(level)
    if (!parsed.success) return { error:'Choose a valid access level for each section.' }
    levels[feature] = parsed.data
  }
  const actions = Object.fromEntries(Array.from(form.entries())
    .filter(([key]) => key.startsWith('function:'))
    .map(([key, value]) => [key.slice(9), value === 'block']))
  const { error } = Object.keys(actions).length
    ? await ctx.db.rpc('save_staff_function_access', {wid,member,overrides,levels,changes:actions})
    : await ctx.db.rpc('save_staff_section_access',{ wid,member,overrides,levels })
  if (error?.code === '42501') return { error: 'You cannot manage this member’s feature access.' }
  if (error?.code === 'PT429') return { error: 'Too many access changes. Wait a minute and try again.' }
  if (error) return { error: 'Feature access could not be saved. Try again.' }
  revalidatePath('/w/'+wid,'layout')
  return { saved: true }
}

export async function removeStaffMember(wid: string, member: string, listFilters: string) {
  const ctx = await requireWorkspace(wid)
  const section = ctx.role==='md' ? 'team' : 'staff'
  if (ctx.sectionLevels[section] !== 'full' || (!['owner','admin','md'].includes(ctx.role) && !ctx.platformAdmin) || !ctx.features.includes(section)
    || !z.uuid().safeParse(member).success || member === ctx.user) return 'You cannot remove this workspace member.'
  const { error } = await ctx.db.rpc('remove_workspace_staff', { wid, member })
  if (error?.code === '42501') return 'You cannot remove this workspace member.'
  if (error?.code === 'PT429') return 'Too many changes. Try again in a minute.'
  if (error?.code === 'PT412') return 'Make somebody else an Owner before removing this one.'
  if (error?.code === 'PGRST202') return 'Update the database to remove workspace members.'
  if (error) return 'The member could not be removed. Try again.'
  revalidatePath('/platform/users')
  staffChangeSaved(wid,listFilters,'saved')
}

export async function transferAndRemoveStaff(wid:string,member:string,listFilters:string,_previous:string,form:FormData) {
  const ctx=await requireWorkspace(wid)
  if (!ctx.platformAdmin || ctx.user===member || !z.uuid().safeParse(member).success) return 'Only a Super Admin can remove an Owner and choose the next one.'
  const successor=z.preprocess(value=>value || null,z.uuid().nullable()).safeParse(form.get('successor'))
  if (!successor.success) return 'Choose an eligible successor.'
  const {error}=await ctx.db.rpc('remove_workspace_access',{wid,member,successor:successor.data})
  if (error?.code==='PT412') return 'Choose an approved workspace member to become the new owner.'
  if (error?.code==='23503') return 'That person is no longer eligible. Choose another workspace member.'
  if (error) return 'Workspace access could not be removed. Refresh and try again.'
  revalidatePath('/platform/users')
  staffChangeSaved(wid,listFilters,'saved')
}

export async function deleteStaffAccount(wid: string, member: string, listFilters: string, _previous: string, form: FormData) {
  const ctx = await requireWorkspace(wid)
  if (ctx.sectionLevels.staff !== 'full' || !sourceAdmins.includes(ctx.role) || !ctx.features.includes('staff')
    || !z.uuid().safeParse(member).success || member === ctx.user) return 'You cannot delete this account.'
  const confirmation = z.string().trim().max(254).pipe(z.email()).safeParse(form.get('confirmation'))
  if (!confirmation.success) return 'Enter the account’s sign-in email to confirm deletion.'
  const { data, error } = await ctx.db.rpc('delete_staff_account', { wid, member, confirmation: confirmation.data })
  if (error?.code === '42501') return 'Your role cannot delete this account.'
  if (error?.code === 'PT403') return 'A Super Admin must delete accounts with access or records in another workspace.'
  if (error?.code === 'PT409') return 'This person owns a workspace or is a Super Admin. If it is only a demo workspace, a Super Admin can delete that first.'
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
  if (error?.code==='PT409' || error?.code==='23505') return 'This person already belongs to the destination workspace, or the Member role is archived there.'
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

export async function inviteFromPlatform(mode:'super_admin'|'recover'|'staff',previous:StaffInvitationState,form:FormData):Promise<StaffInvitationState> {
  if (mode!=='staff' && !await hasPlatformAccess()) return {error:'Only a Super Admin can invite platform administrators or recover setup accounts.'}
  const wid=z.uuid().safeParse(form.get('workspace'))
  if (!wid.success) return {error:'Choose the workspace the person should enter.'}
  if (mode==='super_admin') form.set('requested_role','super_admin')
  if (mode==='staff') {
    if (!z.enum(workspaceRoles).exclude(['owner']).safeParse(form.get('requested_role')).success)
      return {error:'Choose a workspace role.'}
    // The form picker and save must agree on the actor's current workspace scope.
    const {db}=await authenticated()
    const {data,error}=await db.rpc('platform_invitation_workspaces').eq('id',wid.data).maybeSingle()
    if (error) return {error:'Workspace invitation access could not be checked. Refresh and try again.'}
    if (!data) return {error:'You no longer have invitation access to this workspace.'}
  }
  return inviteStaff(wid.data,previous,form)
}

export async function cancelStaffInvitation(wid:string,email:string,expiry:string,from:'platform'|'team'|'staff') {
  const {db}=await requireWorkspace(wid)
  if (!z.email().safeParse(email).success || !z.iso.datetime({offset:true}).safeParse(expiry).success)
    return 'Refresh the invitation list and try again.'
  const {error}=await db.rpc('cancel_staff_invitation',{wid,invite_email:email,expected_expiry:expiry})
  if (error?.code==='42501') return 'This invitation is no longer pending or you cannot cancel it.'
  if (error) return 'The invitation could not be cancelled. Try again.'
  revalidatePath('/w/'+wid+'/settings/team')
  revalidatePath('/w/'+wid+'/team')
  revalidatePath('/platform/users')
  redirect(from==='platform'?'/platform/users?notice=invitationCancelled':
    '/w/'+wid+(from==='team'?'/team':'/settings/team')+'?notice=invitationCancelled')
}

export async function hideStaffInvitation(wid:string,target:string,from:'platform'|'team'|'staff') {
  if (!z.uuid().safeParse(wid).success || !z.uuid().safeParse(target).success)
    return 'Refresh the invitation list and try again.'
  const {db}=await authenticated()
  const {error}=await db.rpc('hide_staff_invitation',{wid:from==='platform'?null:wid,target})
  if (error) return 'Could not hide this invitation. Refresh the list and try again.'
  revalidatePath('/w/'+wid+'/settings/team')
  revalidatePath('/w/'+wid+'/team')
  revalidatePath('/platform/users')
  redirect(from==='platform'?'/platform/users':'/w/'+wid+(from==='team'?'/team':'/settings/team'))
}

export async function managePendingInvitation(wid:string,target:string,expiry:string,operation:'cancel'|'resend'):Promise<string> {
  if (!z.uuid().safeParse(wid).success || !z.uuid().safeParse(target).success ||
    !z.iso.datetime({offset:true}).safeParse(expiry).success || !['cancel','resend'].includes(operation))
    return 'Refresh the invitation list and try again.'
  const ctx=await requireWorkspace(wid)
  if (!ctx.platformAdmin && (ctx.membershipRole!=='admin' || !ctx.features.includes('staff')))
    return 'You cannot manage this invitation.'
  if (operation==='resend' && !invitationDeliveryKey() && !staffMailer())
    return 'Email delivery is unavailable. The previous link is unchanged.'
  const {data,error}=await ctx.db.rpc('manage_pending_invitation',{wid,target,expected_expiry:expiry,operation})
  if (error?.code==='PT410') return 'This invitation was already accepted. The membership is unchanged.'
  if (error?.code==='PT429') return 'Wait a few minutes before trying again.'
  if (error?.code==='PT409') return 'This invitation has changed. Refresh the list before trying again.'
  if (error) return 'The invitation is unavailable or outside your access.'
  const code=inviteCode(data)
  const delivery=operation==='resend' && code ? await deliverStaffSetup(ctx,code) : null
  revalidatePath('/platform')
  revalidatePath('/platform/users')
  revalidatePath('/w/'+wid,'layout')
  if (operation==='cancel') return 'cancelled'
  return delivery?.queued ? 'Invitation queued for delivery.' : delivery?.sent ? 'Setup email accepted for delivery.'
    : delivery?.error ?? 'Delivery failed. Refresh the invitation list and try again.'
}

export async function cancelPendingInvitations(requested:{wid:string;target:string;expiry:string}[]):Promise<string> {
  const parsed=z.array(z.object({wid:z.uuid(),target:z.uuid(),expiry:z.iso.datetime({offset:true})})).min(1).max(100).safeParse(requested)
  if (!parsed.success) return 'Refresh the list and select up to 100 invitations.'
  const {db}=await authenticated()
  // Each cancellation runs the same permission and version checks in a single transaction.
  const {data,error}=await db.rpc('cancel_pending_invitations',{requested:parsed.data})
  if (error?.code==='PT429') return 'Up to 60 invitations of one workspace can be deleted in a minute. Nothing was deleted. Select fewer, or wait a minute.'
  if (error?.code==='PT409' || error?.code==='PT410') return 'An invitation changed. Nothing was deleted. Refresh the list.'
  if (error?.code==='42501') return 'You no longer have access to every selected invitation. Nothing was deleted.'
  if (error || data!==parsed.data.length) return 'Could not confirm deletion. Refresh the list before trying again.'
  revalidatePath('/platform')
  revalidatePath('/platform/users')
  for (const wid of new Set(parsed.data.map(item=>item.wid))) revalidatePath('/w/'+wid,'layout')
  return 'cancelled'
}
