import { type NextRequest } from 'next/server'
import { exchangeGoogleCode, getGoogleConfig, googleStateSeconds, openGoogleState } from '@/modules/google/oauth'
import { googleCookieOptions, googleRouteHeaders, googleSettingsRedirect } from '@/modules/google/oauth-route'
import { canManageGoogle, storeGoogleGrant } from '@/modules/google/server'
import { requireWorkspaceFeature } from '@/modules/workspace/session'

export async function GET(request:NextRequest) {
  const config = getGoogleConfig()
  if (!config) return new Response(null,{status:503,headers:googleRouteHeaders})
  const params = request.nextUrl.searchParams
  const state = openGoogleState(config,request.cookies.get(config.cookieName)?.value ?? '',params.get('state') ?? '')
  if (!state) {
    const response = new Response('Google authorization expired or could not be verified. Restart it from Integrations.',
      {status:400,headers:googleRouteHeaders})
    return response
  }
  const ctx = await requireWorkspaceFeature(state.workspace,'integrations','full')
  const response = (notice:string) => {
    const redirect = googleSettingsRedirect(config,state.workspace,state.source,notice,state.client)
    redirect.cookies.set(config.cookieName,'',{...googleCookieOptions(config),maxAge:0})
    return redirect
  }
  if (!canManageGoogle(ctx) || ctx.user!==state.user || ctx.sessionId!==state.session) {
    return new Response(null,{status:403,headers:googleRouteHeaders})
  }
  if (params.has('error')) return response('denied')
  const code = params.get('code')
  if (!code || code.length>2048) return response('error')
  try {
    const refresh = await exchangeGoogleCode(config,state.source,code,state.verifier)
    await storeGoogleGrant(ctx,config,state.source,refresh,state.expires-googleStateSeconds*1000)
    return response('connected')
  } catch {
    return response('error')
  }
}
