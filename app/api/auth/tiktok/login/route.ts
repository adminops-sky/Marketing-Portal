import { socialApps } from '@/modules/meta/app-config'
import { redirect } from 'next/navigation'
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { metaPortfolioPath, metaStateSeconds, sealMetaState } from '@/modules/meta/oauth'
import { metaDatabase } from '@/modules/meta/server'
import { tiktokCallback, tiktokLoginUrl } from '@/modules/meta/tiktok'
import { sourceAdmins } from '@/modules/workspace/contracts'
import { requireWorkspaceFeature } from '@/modules/workspace/session'

export async function GET(request:NextRequest) {
  const workspace = z.uuid().safeParse(request.nextUrl.searchParams.get('workspace')).data
  if (!workspace) return new Response(null,{status:404})
  const ctx = await requireWorkspaceFeature(workspace,'portfolio','full')
  if (!sourceAdmins.includes(ctx.role)) return new Response(null,{status:404})
  const config = (await socialApps()).tiktok
  if (!config || !metaDatabase()) redirect(metaPortfolioPath(workspace,'tiktok-setup'))
  const session = z.uuid().safeParse(ctx.sessionId).data
  if (!session) redirect('/login')
  const budget = await ctx.db.rpc('take_meta_oauth_budget',{wid:workspace})
  if (!budget.data) redirect(metaPortfolioPath(workspace,'rate'))
  const state = sealMetaState('tiktok:'+config.secret,{workspace,user:ctx.user,session})
  const response = NextResponse.redirect(tiktokLoginUrl(config,state.state))
  response.headers.set('Cache-Control','private, no-store')
  response.headers.set('Referrer-Policy','no-referrer')
  response.cookies.set(config.cookie,state.cookie,{secure:true,httpOnly:true,sameSite:'lax',path:tiktokCallback,maxAge:metaStateSeconds})
  return response
}
