'use server'

import {redirect} from 'next/navigation'
import {z} from 'zod'
import {oauthAuthorizationId} from '@/lib/invite-continuation'
import {authenticated} from '@/lib/supabase'
import {connectorResource} from '@/modules/integrations/urls'

export async function consentToConnector(form: FormData) {
  const input=z.object({
    authorization:oauthAuthorizationId, workspace:z.uuid().optional(), decision:z.enum(['allow','deny']),
    access:z.enum(['read','manage']).default('read'),
  }).safeParse(Object.fromEntries(form))
  if (!input.success) redirect('/oauth/consent?notice=invalid')
  const {authorization,decision,workspace,access}=input.data
  const {db,user}=await authenticated(undefined,authorization)
  const target='/oauth/consent?authorization_id='+authorization
  const resource=connectorResource()
  if (!resource) redirect(target+'&notice=unavailable')
  const details=await db.auth.oauth.getAuthorizationDetails(authorization)
  if (details.error || !details.data || !('authorization_id' in details.data) || details.data.user.id!==user) {
    redirect(target+'&notice=unavailable')
  }
  const client=details.data.client.id
  if (decision==='deny') {
    const denied=await db.auth.oauth.denyAuthorization(authorization,{skipBrowserRedirect:true})
    if (denied.error||!denied.data?.redirect_url) redirect(target+'&notice=unavailable')
    redirect(denied.data.redirect_url)
  }
  if (!workspace) redirect(target+'&notice=invalid')
  const grant=await db.rpc('grant_agent_workspace_access',{
    wid:workspace,client_identifier:client,resource,management:access==='manage',
  })
  if (grant.error) redirect(target+'&notice='+(access==='manage' && grant.error.code==='42501' ? 'management' : 'unavailable'))
  const approved=await db.auth.oauth.approveAuthorization(authorization,{skipBrowserRedirect:true})
  if (approved.error || !approved.data?.redirect_url) {
    await db.rpc('revoke_agent_workspace',{wid:workspace,client_identifier:client,resource})
    redirect(target+'&notice=unavailable')
  }
  redirect(approved.data.redirect_url)
}
