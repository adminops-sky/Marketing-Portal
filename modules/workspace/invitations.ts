'use server'
import { redirect } from 'next/navigation'
import { authPagePath, inviteCode, invitePath } from '@/lib/invite-continuation'
import { authenticatedSession } from '@/lib/supabase'
import { staffInvitationPath } from './staff-invitation'

export async function redeemInvite(form: FormData) {
  const code = inviteCode(form.get('code'))
  const { db } = await authenticatedSession(code)
  if (!code) redirect(invitePath('/join',undefined,'invalid'))
  const {data,error} = await db.rpc('redeem_workspace_invite',{invite_code:code})
  if (error?.code==='PT422') redirect(staffInvitationPath+'?password=1&invite='+code)
  if (error?.code==='PT403') redirect(authPagePath('/pending-approval',{invite:code,authorizationId:undefined}))
  if (error || typeof data!=='string') redirect(invitePath('/join',code,'invalid'))
  // The sign-in was issued before the invitation gave the account its name.
  await db.auth.refreshSession()
  redirect('/w/'+data)
}
