'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { eachRecord, type BulkResult, type BulkRow } from '@/lib/bulk'
import { authenticated } from '@/lib/supabase'
import { deleteProfilePhoto } from '@/modules/integrations/cloudinary-avatar'
import { roleHasNoDepartment, workspaceRoles } from '@/modules/workspace/contracts'
import { hasPlatformAccess } from '@/modules/workspace/session'

const role = z.enum(workspaceRoles).exclude(['owner'])
const profile = z.object({
  name:z.string().trim().min(1).max(80),
  title:z.string().trim().max(100),
  role:role.optional(),
  department:z.preprocess(value=>value || null,z.string().regex(/^[A-Z][A-Z0-9]{1,7}$/).nullable()),
})
const signInEmail = z.string().trim().toLowerCase().pipe(z.email().max(254))
const errors:Record<string,string> = {
  '42501':'Your account cannot perform this action.',
  '23514':'Check the values and try again.',
  '23503':'Choose an eligible manager and department from this workspace.',
  'PT403':'A Super Admin must delete an account with access or records in another workspace.',
  'PT409':'The selected role is archived or the account has a protected role. Check the account details.',
  'PT412':'At least one approved Super Admin must remain.',
  'PT429':'Too many account changes. Try again in a minute.',
  PGRST202:'This feature needs a database update. Contact your administrator.',
}

function destination(wid: string | null, notice: string): never {
  revalidatePath('/platform')
  revalidatePath('/platform/users')
  if (wid) revalidatePath('/w/'+wid,'layout')
  const params = new URLSearchParams({notice})
  if (wid) params.set('workspace',wid)
  redirect('/platform/users?'+params)
}

export async function savePlatformUser(wid:string|null, member:string, _previous:string, form:FormData) {
  const {db}=await authenticated()
  const input=profile.extend({role:z.union([profile.shape.role,z.literal('super_admin')])}).safeParse(Object.fromEntries(form))
  if (!input.success || !z.uuid().safeParse(member).success) return 'Enter a valid display name, job title, role and department.'
  const {name,title,role,department}=input.data
  if (role==='super_admin' && (!wid || !await hasPlatformAccess())) return 'Only a Super Admin can grant platform access.'
  if (wid && department && roleHasNoDepartment(role)) return 'This role cannot have a department.'
  if (wid && role==='head' && !department) return 'Choose a department for the department head.'
  const {error}=await db.rpc('edit_platform_user',{
    wid,member,member_name:name,title,requested_role:wid ? role ?? null : null,department:wid ? department : null,
  })
  if (error) return errors[error.code] ?? 'The account could not be saved. Try again.'
  return destination(wid,'platformAccountUpdated')
}

export async function removePlatformWorkspaceMember(wid:string,member:string,_previous:string,form:FormData) {
  const [{db,user},platformAdmin]=await Promise.all([authenticated(),hasPlatformAccess()])
  const successor=z.preprocess(value=>value || null,z.uuid().nullable()).safeParse(form.get('successor'))
  if (!platformAdmin || member===user || !z.uuid().safeParse(wid).success || !z.uuid().safeParse(member).success)
    return 'Only another Super Admin can remove this workspace membership.'
  if (!successor.success) return 'Choose an eligible successor.'
  const {error}=await db.rpc('remove_workspace_access',{wid,member,successor:successor.data})
  if (error?.code==='PT412') return 'Choose an approved workspace member to become the new owner.'
  if (error?.code==='23503') return 'That person is no longer eligible. Choose another workspace member.'
  if (error?.code==='42501') return 'This membership is already removed or your access has changed.'
  if (error) return errors[error.code] ?? 'Workspace access could not be removed. Try again.'
  return destination(wid,'platformWorkspaceAccessRemoved')
}

export async function removePlatformUser(wid:string|null, member:string, _previous:string, form:FormData) {
  const {db}=await authenticated()
  const confirmation=signInEmail.safeParse(form.get('confirmation'))
  if (!confirmation.success || !z.uuid().safeParse(member).success) return 'Enter the account’s current sign-in email.'
  const {data,error}=await db.rpc('delete_platform_user',{wid,member,confirmation:confirmation.data})
  if (error?.code==='PT409') return 'Transfer workspace ownership or check whether the account has a protected role before deleting it. If they own only a demo workspace, delete that first.'
  if (error?.code==='23514') return 'Enter the account’s current sign-in email.'
  if (error || !data) return (error && errors[error.code]) ?? 'The account could not be deleted. Try again.'
  return destination(wid,await deletePhotos(member,data) ? 'staffAccountDeleted' : 'staffAccountDeletedCleanup')
}

/** False when a stored photo of a deleted account is still there. */
async function deletePhotos(member:string,{avatar_revision,avatar_cleanup_revision}:{avatar_revision:string|null;avatar_cleanup_revision:string|null}) {
  const cleanup=await Promise.allSettled([...new Set([avatar_revision,avatar_cleanup_revision])].flatMap(value=>{
    const revision=z.uuidv4().safeParse(value)
    return revision.success ? [deleteProfilePhoto(member,revision.data)] : []
  }))
  return cleanup.every(result=>result.status==='fulfilled')
}

/** Accounts from "Removed and unassigned accounts". The database refuses one that is in a workspace again. `version` is the email the person confirmed. */
export async function deleteAccountsWithoutWorkspace(rows:BulkRow[]):Promise<BulkResult> {
  const {db}=await authenticated()
  if (!await hasPlatformAccess()) return {failed:rows.map(({id})=>id),error:'Only a Super Admin can delete accounts.'}
  const result=await eachRecord(rows,async({id,version})=>{
    const {data,error}=await db.rpc('delete_platform_user',{wid:null,member:id,confirmation:version ?? ''})
    if (data && !await deletePhotos(id,data)) console.error('Photos of a deleted account are still stored',{member:id})
    return error
  },{PGRST202:errors.PGRST202,PT409:errors.PT409,'23514':'The email address changed. Refresh the list.','42501':'It is in a workspace again, or it was already deleted. Refresh the list.'})
  revalidatePath('/platform/users')
  return result
}

export async function removeUnfinishedInvitationAccount(wid:string,target:string,member:string,_previous:string,form:FormData) {
  const {db,user}=await authenticated()
  const confirmation=signInEmail.safeParse(form.get('confirmation'))
  if (!confirmation.success) return 'Enter the invited email address.'
  if (user===member || ![wid,target,member].every(id=>z.uuid().safeParse(id).success) || !await hasPlatformAccess())
    return 'Only a Super Admin can remove an unfinished setup account.'
  const {error}=await db.rpc('remove_unfinished_invitation_account',{wid,target,member,confirmation:confirmation.data})
  if (error?.code==='23514') return 'Enter the invited email address.'
  if (error?.code==='42501') return 'This account is no longer eligible for removal. Refresh the invitation list.'
  if (error) return errors[error.code] ?? 'The setup account could not be removed. Try again.'
  revalidatePath('/w/'+wid+'/settings/team')
  return destination(null,'invitationAccountRemoved')
}

export async function revokeSuperAdmin(member:string,_previous:string,form:FormData) {
  const {db,user}=await authenticated()
  if (user===member || !await hasPlatformAccess() || !z.uuid().safeParse(member).success)
    return 'Only another Super Admin can revoke this access.'
  const confirmation=signInEmail.safeParse(form.get('confirmation'))
  if (!confirmation.success) return 'Enter the account’s current sign-in email.'
  const {error}=await db.rpc('revoke_platform_administrator',{member,confirmation:confirmation.data})
  if (error?.code==='23514') return 'Enter the account’s current sign-in email.'
  if (error) return errors[error.code] ?? 'Super Admin access could not be revoked. Try again.'
  revalidatePath('/w/[workspace]','layout')
  return destination(null,'platformAccessRevoked')
}
