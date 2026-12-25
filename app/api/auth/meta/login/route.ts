import { socialApps } from '@/modules/meta/app-config'
import { redirect } from 'next/navigation'
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { metaCallbackPath, metaLoginUrl, metaPortfolioPath, metaStateSeconds, sealMetaState } from '@/modules/meta/oauth'
import { metaDatabase } from '@/modules/meta/server'
import { sourceAdmins } from '@/modules/workspace/contracts'
import { requireWorkspaceFeature } from '@/modules/workspace/session'

export async function GET(request: NextRequest) {
  const input = z.uuid().safeParse(request.nextUrl.searchParams.get('workspace'))
  if (!input.success) return new Response('Workspace unavailable', { status: 404 })
  const workspace = input.data
  const ctx = await requireWorkspaceFeature(workspace,'portfolio','full')
  if (!sourceAdmins.includes(ctx.role)) return new Response('Workspace unavailable', { status: 404 })
  const config = (await socialApps()).meta
  if (!config || !metaDatabase()) redirect(metaPortfolioPath(workspace, 'setup'))

  const session = z.uuid().safeParse(ctx.sessionId)
  if (!session.success) redirect('/login')
  const budget = await ctx.db.rpc('take_meta_oauth_budget', { wid: workspace })
  if (budget.error) redirect(metaPortfolioPath(workspace, 'failed'))
  if (!budget.data) redirect(metaPortfolioPath(workspace, 'rate'))
  const state = sealMetaState(config.appSecret, { workspace, user: ctx.user, session: session.data })
  const response = NextResponse.redirect(metaLoginUrl(config, state.state, request.nextUrl.searchParams.get('retry') === '1',
    request.nextUrl.searchParams.get('ads') === '1', request.nextUrl.searchParams.get('business') === '1'))
  response.headers.set('Cache-Control', 'private, no-store')
  response.headers.set('Referrer-Policy', 'no-referrer')
  response.cookies.set(config.cookieName, state.cookie, {
    httpOnly: true, secure: config.secure, sameSite: 'lax', path: metaCallbackPath, maxAge: metaStateSeconds,
  })
  return response
}
