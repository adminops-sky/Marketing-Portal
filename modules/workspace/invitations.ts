'use server'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { canonicalAppOrigin } from '@/lib/config'
import { inviteCode, invitePath } from '@/lib/invite-continuation'
import { authenticated } from '@/lib/supabase'
import { sourceAdmins } from './contracts'
import { requireWorkspace } from './session'

type InviteState = { code?: string; link?: string; error?: string }

export async function createInvite(wid: string, _previous: InviteState, form: FormData): Promise<InviteState> {
  const { db, role, features, sectionLevels } = await requireWorkspace(wid)
  if (sectionLevels.staff!=='full' || !sourceAdmins.includes(role) || !features.includes('staff')) return { error: 'You need workspace admin access.' }
  const input = z.object({ email:z.email().max(254), role:z.enum(['admin','md','head','manager','lead','member','analyst','viewer']) }).safeParse(Object.fromEntries(form))
  if (!input.success) return { error: 'Enter a valid work email and workspace role.' }
  const {data,error} = await db.rpc('create_workspace_invite',{ wid, invite_email:input.data.email, invite_role:input.data.role })
  const code = inviteCode(data)
  if (error || !code) return { error:'The invitation could not be created. Check permissions and pending invites.' }
  const path = invitePath('/join',code)
  const app = canonicalAppOrigin()
  return { code, link: app ? new URL(path,app).href : path }
}

export async function redeemInvite(form: FormData) {
  const code = inviteCode(form.get('code'))
  const { db } = await authenticated(code)
  if (!code) redirect(invitePath('/join',undefined,'invalid'))
  const {data,error} = await db.rpc('redeem_workspace_invite',{invite_code:code})
  if (error || typeof data!=='string') redirect(invitePath('/join',code,'invalid'))
  redirect('/w/'+data)
}

export async function updateMemberRole(wid: string,form: FormData) {
  const {db,role,features,sectionLevels}=await requireWorkspace(wid)
  const target='/w/'+wid+'/team'
  if (sectionLevels.staff!=='full' || !sourceAdmins.includes(role) || !features.includes('staff')) redirect(target+'?notice=permission')
  const input=z.object({member:z.uuid(),requested_role:z.enum(['admin','md','head','manager','lead','member','analyst','viewer'])}).safeParse(Object.fromEntries(form))
  if (!input.success) redirect(target+'?notice=invalid')
  const {error}=await db.rpc('update_workspace_member_role',{wid,...input.data})
  if (error?.code==='42501') redirect(target+'?notice=permission')
  if (error?.code==='PT429') redirect(target+'?notice=rate')
  if (error) redirect(target+'?notice=server')
  redirect(target+'?notice=saved')
}
