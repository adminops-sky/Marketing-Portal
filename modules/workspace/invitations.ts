'use server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { authPagePath, inviteCode, invitePath } from '@/lib/invite-continuation'
import { authenticatedSession } from '@/lib/supabase'
import { sourceAdmins, workspaceRoles } from './contracts'
import { staffInvitationPath } from './staff-invitation'
import { requireWorkspace } from './session'

export async function redeemInvite(form: FormData) {
  const code = inviteCode(form.get('code'))
  const { db } = await authenticatedSession(code)
  if (!code) redirect(invitePath('/join',undefined,'invalid'))
  const {data,error} = await db.rpc('redeem_workspace_invite',{invite_code:code})
  if (error?.code==='PT422') redirect(staffInvitationPath+'?password=1&invite='+code)
  if (error?.code==='PT403') redirect(authPagePath('/pending-approval',{invite:code,authorizationId:undefined}))
  if (error || typeof data!=='string') redirect(invitePath('/join',code,'invalid'))
  redirect('/w/'+data)
}

export async function updateMemberRole(wid: string,form: FormData) {
  const {db,role,features,sectionLevels,platformAdmin}=await requireWorkspace(wid)
  const target='/w/'+wid+'/team'
  if (sectionLevels.staff!=='full' || !sourceAdmins.includes(role) || !features.includes('staff')) redirect(target+'?notice=permission')
  const input=z.object({member:z.uuid(),requested_role:z.union([z.enum(workspaceRoles).exclude(['owner']),z.literal('super_admin')])}).safeParse(Object.fromEntries(form))
  if (!input.success) redirect(target+'?notice=invalid')
  const promote=input.data.requested_role==='super_admin'
  if (promote && !platformAdmin) redirect(target+'?notice=permission')
  const {error}=promote ? await db.rpc('update_staff_access',{wid,...input.data,department:null})
    : await db.rpc('update_workspace_member_role',{wid,...input.data})
  if (error?.code==='42501') redirect(target+'?notice=permission')
  if (error?.code==='PT429') redirect(target+'?notice=rate')
  if (error) redirect(target+'?notice=server')
  revalidatePath('/w/'+wid,'layout')
  revalidatePath('/platform','layout')
  redirect(target+'?notice=saved')
}
