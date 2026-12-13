import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { googleSources } from '@/modules/google/contracts'
import { getGoogleConfig, googleConsentUrl, sealGoogleState } from '@/modules/google/oauth'
import { googleCookieOptions, googleRouteHeaders, googleSettingsRedirect } from '@/modules/google/oauth-route'
import { canManageGoogle } from '@/modules/google/server'
import { serviceDatabase } from '@/lib/supabase'
import { canonicalAppOrigin } from '@/lib/config'
import { requireWorkspaceFeature } from '@/modules/workspace/session'

export async function GET(request:NextRequest) {
  const params = request.nextUrl.searchParams
  const input = z.object({workspace:z.uuid(),source:z.enum(googleSources),client:z.uuid().optional()}).safeParse({
    workspace:params.get('workspace'),source:params.get('source'),client:params.get('client') ?? undefined,
  })
  if (!input.success) return new Response(null,{status:404,headers:googleRouteHeaders})
  const {workspace,source,client} = input.data
  const ctx = await requireWorkspaceFeature(workspace,'integrations','full')
  if (!canManageGoogle(ctx)) return new Response(null,{status:404,headers:googleRouteHeaders})
  const session = z.uuid().safeParse(ctx.sessionId)
  const config = getGoogleConfig()
  const origin = canonicalAppOrigin()
  if (!origin) return new Response(null,{status:503,headers:googleRouteHeaders})
  if (!session.success || !config || !serviceDatabase()) return googleSettingsRedirect({origin},workspace,source,'setup',client)
  if (config.origin!==request.nextUrl.origin) return googleSettingsRedirect(config,workspace,source,'canonical',client)
  const settings = await ctx.db.from('google_report_settings').select('enabled').eq('workspace_id',workspace).maybeSingle()
  if (settings.error || !settings.data?.enabled) return googleSettingsRedirect(config,workspace,source,'enableFirst',client)
  const budget = await ctx.db.rpc('take_workspace_budget',{wid:workspace,operation_name:'mutation'})
  if (budget.error || !budget.data) return googleSettingsRedirect(config,workspace,source,'error',client)
  const state = sealGoogleState(config,{workspace,source,client,user:ctx.user,session:session.data})
  const response = NextResponse.redirect(googleConsentUrl(config,source,state),{headers:googleRouteHeaders})
  response.cookies.set(config.cookieName,state.cookie,googleCookieOptions(config))
  return response
}
