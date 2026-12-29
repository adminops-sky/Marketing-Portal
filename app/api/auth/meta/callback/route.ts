import { socialApps } from '@/modules/meta/app-config'
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { exchangeMetaCode, MetaGraphError } from '@/modules/meta/graph'
import { metaCallbackPath, metaPortfolioPath, openMetaState } from '@/modules/meta/oauth'
import { metaDatabase, renewCompanyAccounts } from '@/modules/meta/server'
import { sourceAdmins } from '@/modules/workspace/contracts'
import { requireWorkspace } from '@/modules/workspace/session'

const privateHeaders = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' }

export async function GET(request: NextRequest) {
  const config = (await socialApps()).meta
  const admin = metaDatabase()
  if (!config || !admin) return new Response('Meta connection unavailable', { status: 503, headers: privateHeaders })

  const state = openMetaState(config.appSecret, request.cookies.get(config.cookieName)?.value ?? '',
    request.nextUrl.searchParams.get('state') ?? '')
  if (!state) return new Response('Meta connection expired. Open Company Portfolio to try again.',
    { status: 400, headers: privateHeaders })

  const response = (status: string) => {
    const redirect = NextResponse.redirect(new URL(metaPortfolioPath(state.workspace, status), config.origin), {
      headers: privateHeaders,
    })
    redirect.cookies.set(config.cookieName, '', {
      httpOnly: true, secure: config.secure, sameSite: 'lax', path: metaCallbackPath, maxAge: 0,
    })
    return redirect
  }

  const ctx = await requireWorkspace(state.workspace)
  if (ctx.sectionLevels.portfolio!=='full' || !sourceAdmins.includes(ctx.role) || !ctx.features.includes('portfolio') || ctx.user !== state.user || ctx.sessionId !== state.session) {
    return response('permission')
  }
  if (request.nextUrl.searchParams.has('error')) return response('cancelled')
  const code = z.string().min(1).max(4096).safeParse(request.nextUrl.searchParams.get('code'))
  if (!code.success) return response('failed')
  const budget = await ctx.db.rpc('take_meta_oauth_budget', { wid: state.workspace })
  if (budget.error) return response('failed')
  if (!budget.data) return response('rate')

  try {
    const connected = await exchangeMetaCode(config, code.data)
    const { error } = await admin.rpc('set_meta_graph_token', {
      wid: state.workspace, actor_id: ctx.user, long_lived_token: connected.token, expires_at: connected.expiresAt,
    })
    if (!error) await renewCompanyAccounts(admin,config,state.workspace,ctx.user).catch(()=>console.warn('Meta accounts kept their earlier token'))
    return response(error ? 'failed' : 'connected')
  } catch (error) {
    const reason = error instanceof MetaGraphError ? error.reason : null
    return response(reason==='issuer' ? 'app-secret' : reason==='rate' ? 'provider-rate' : 'failed')
  }
}
