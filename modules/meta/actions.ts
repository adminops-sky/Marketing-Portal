'use server'

import { notFound, redirect } from 'next/navigation'
import { z } from 'zod'
import { sourceAdmins } from '@/modules/workspace/contracts'
import { requireWorkspaceFeature } from '@/modules/workspace/session'
import { exchangeMetaUserToken, listManagedPages, metaPageId, MetaGraphError, metaUserToken, verifyMetaPageToken } from './graph'
import { getMetaConfig, metaPageGraphConfig, metaPortfolioPath } from './oauth'
import { metaDatabase, refreshMetaPortfolio } from './server'

async function reserveMetaOAuth(ctx: Awaited<ReturnType<typeof requireWorkspaceFeature>>) {
  const wid = ctx.workspace.id
  const budget = await ctx.db.rpc('take_meta_oauth_budget', { wid })
  if (budget.error || !budget.data) redirect(metaPortfolioPath(wid, budget.error ? 'failed' : 'rate'))
}

export async function connectMetaPageToken(workspace: string, form: FormData) {
  const ctx = await requireWorkspaceFeature(workspace, 'integrations', 'full')
  if (!sourceAdmins.includes(ctx.role) || !ctx.features.includes('portfolio')) notFound()
  const admin = metaDatabase()
  const input = z.object({page_id:metaPageId,token:metaUserToken}).safeParse(Object.fromEntries(form))
  if (!admin) redirect(metaPortfolioPath(workspace,'page-token-setup'))
  if (!input.success) redirect(metaPortfolioPath(workspace,'page-token-format'))
  await reserveMetaOAuth(ctx)

  let page
  try {
    page = await verifyMetaPageToken(metaPageGraphConfig(process.env),input.data.page_id,input.data.token)
  } catch (error) {
    const reason = error instanceof MetaGraphError ? error.reason : 'unavailable'
    redirect(metaPortfolioPath(workspace,reason==='rate' ? 'rate' : 'page-token-'+reason))
  }
  const {error} = await admin.rpc('connect_meta_page_credential',{
    wid:workspace,actor_id:ctx.user,selected_id:page.id,selected_name:page.name,selected_token:input.data.token,
    selected_ig_id:null,selected_ig_name:null,
  })
  redirect(metaPortfolioPath(workspace,error ? (error.code==='PGRST202'?'migration':'failed') : 'selected'))
}

export async function connectMetaToken(workspace: string, form: FormData) {
  const ctx = await requireWorkspaceFeature(workspace, 'portfolio', 'full')
  if (!sourceAdmins.includes(ctx.role)) notFound()
  const token = metaUserToken.safeParse(form.get('token'))
  const config = getMetaConfig(process.env)
  const admin = metaDatabase()
  if (!config || !admin) redirect(metaPortfolioPath(workspace, 'setup'))
  if (!token.success) redirect(metaPortfolioPath(workspace, 'token-invalid'))
  await reserveMetaOAuth(ctx)

  let connection: Awaited<ReturnType<typeof exchangeMetaUserToken>> | undefined
  try {
    const exchanged = await exchangeMetaUserToken(config, token.data)
    const pages = await listManagedPages(config, exchanged.token)
    if (pages.length) connection = exchanged
  } catch (error) {
    const reason = error instanceof MetaGraphError ? error.reason : 'unavailable'
    const status = reason === 'rate' ? 'rate' : reason==='issuer' ? 'token-issuer' : reason==='access' ? 'token-access' : 'token-invalid'
    redirect(metaPortfolioPath(workspace, status))
  }
  if (!connection) redirect(metaPortfolioPath(workspace, 'token-no-pages'))
  const { error } = await admin.rpc('set_meta_graph_token', {
    wid: workspace, actor_id: ctx.user, long_lived_token: connection.token, expires_at: connection.expiresAt,
  })
  redirect(metaPortfolioPath(workspace, error ? 'failed' : 'connected'))
}

export async function refreshPortfolio(workspace: string) {
  const ctx = await requireWorkspaceFeature(workspace, 'portfolio', 'full')
  if (!sourceAdmins.includes(ctx.role)) notFound()
  const admin = metaDatabase()
  if (!admin) redirect(metaPortfolioPath(workspace, 'setup'))
  const budget = await ctx.db.rpc('take_meta_page_budget', { wid: workspace })
  if (budget.error || !budget.data) redirect(metaPortfolioPath(workspace, budget.error ? 'failed' : 'rate'))
  const refreshed = await refreshMetaPortfolio(admin, workspace)
  redirect(metaPortfolioPath(workspace, refreshed ? 'refreshed' : 'refresh-pending'))
}

export async function selectPortfolioPage(workspace: string, form: FormData) {
  const ctx = await requireWorkspaceFeature(workspace,'portfolio','full')
  if (!sourceAdmins.includes(ctx.role)) notFound()
  const page = metaPageId.safeParse(form.get('page_id'))
  if (!page.success) redirect(metaPortfolioPath(workspace, 'page-required'))
  const config = getMetaConfig(process.env)
  const admin = metaDatabase()
  if (!config || !admin) redirect(metaPortfolioPath(workspace, 'setup'))
  const budget = await ctx.db.rpc('take_meta_page_budget', { wid: workspace })
  if (budget.error) redirect(metaPortfolioPath(workspace, 'failed'))
  if (!budget.data) redirect(metaPortfolioPath(workspace, 'rate'))

  const authorization = await admin.rpc('get_meta_graph_token', { wid: workspace, actor_id: ctx.user })
  if (authorization.error) redirect(metaPortfolioPath(workspace, 'failed'))
  const record = authorization.data?.[0]
  if (!record || (record.expires_at && Date.parse(record.expires_at) <= Date.now())) {
    redirect(metaPortfolioPath(workspace, 'expired'))
  }

  let pages
  try {
    pages = await listManagedPages(config, record.user_token)
  } catch (error) {
    const status = error instanceof MetaGraphError && ['expired','rate'].includes(error.reason) ? error.reason : 'failed'
    redirect(metaPortfolioPath(workspace, status))
  }
  const selected = pages.find(candidate => candidate.id === page.data)
  if (!selected) redirect(metaPortfolioPath(workspace, 'page-unavailable'))
  const { error } = await admin.rpc('select_meta_page', {
    wid: workspace, actor_id: ctx.user, authorization_revision: record.revision,
    selected_id: selected.id, selected_name: selected.name, selected_token: selected.token,
    selected_ig_id: selected.instagram?.id ?? null, selected_ig_name: selected.instagram?.username || null,
  })
  redirect(metaPortfolioPath(workspace, error ? (error.code === 'PT409' ? 'expired' : 'failed') : 'selected'))
}

export async function disconnectPortfolio(workspace: string) {
  const ctx = await requireWorkspaceFeature(workspace,'portfolio','full')
  if (!sourceAdmins.includes(ctx.role)) notFound()
  const { error } = await ctx.db.rpc('disconnect_meta_portfolio', { wid: workspace })
  redirect(metaPortfolioPath(workspace, error ? (error.code === 'PT429' ? 'rate' : 'failed') : 'disconnected'))
}
