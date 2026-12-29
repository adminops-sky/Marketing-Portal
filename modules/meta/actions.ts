'use server'

import { managedApp, socialApps } from '@/modules/meta/app-config'
import { notFound, redirect } from 'next/navigation'
import { z } from 'zod'
import { sourceAdmins } from '@/modules/workspace/contracts'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { requireWorkspaceFeature } from '@/modules/workspace/session'
import { listMetaAccounts, exchangeMetaUserToken, listManagedPages, metaPageId, MetaGraphError, metaUserToken, verifyMetaPageToken } from './graph'
import { metaPortfolioPath } from './oauth'
import { revokeTikTok, tiktokCredential } from './tiktok'
import { metaDatabase, refreshMetaPortfolio, renewCompanyAccounts } from './server'

async function reserveMetaOAuth(ctx: Awaited<ReturnType<typeof requireWorkspaceFeature>>) {
  const wid = ctx.workspace.id
  const budget = await ctx.db.rpc('take_meta_oauth_budget', { wid })
  if (budget.error || !budget.data) redirect(metaPortfolioPath(wid, budget.error ? 'failed' : 'rate'))
}

export async function connectMetaPageToken(workspace: string, form: FormData) {
  const ctx = await requireWorkspaceFeature(workspace, 'integrations', 'full')
  if (!sourceAdmins.includes(ctx.role) || !ctx.features.includes('portfolio') || ctx.sectionLevels.portfolio!=='full') notFound()
  const admin = metaDatabase()
  const input = z.object({page_id:metaPageId,token:metaUserToken}).safeParse(Object.fromEntries(form))
  if (!admin) redirect(metaPortfolioPath(workspace,'page-token-setup'))
  if (!input.success) redirect(metaPortfolioPath(workspace,'page-token-format'))
  // A Page token takes the place of a Facebook sign-in, and Instagram and the ad accounts need that one.
  const signedIn = (await ctx.db.rpc('social_meta_status',{wid:workspace})).data?.[0]
  if (signedIn && !(signedIn.expires_at && Date.parse(signedIn.expires_at)<=Date.now())) redirect(metaPortfolioPath(workspace,'page-token-signed-in'))
  await reserveMetaOAuth(ctx)

  let page
  try {
    page = await verifyMetaPageToken((await socialApps()).page,input.data.page_id,input.data.token)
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
  const config = (await socialApps()).meta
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
  if (!error) await renewCompanyAccounts(admin,config,workspace,ctx.user).catch(()=>console.warn('Meta accounts kept their earlier token'))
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

export async function chooseCompanyAccount(workspace:string,form:FormData) {
  const ctx = await requireWorkspaceFeature(workspace,'portfolio','full')
  if (!sourceAdmins.includes(ctx.role)) notFound()
  const admin = metaDatabase()
  const network = z.enum(['facebook','instagram','meta_ads','tiktok']).safeParse(form.get('network')).data
  const selected = (network==='tiktok'?z.uuid():metaPageId).safeParse(form.get('account')).data
  if (!admin || !network || !selected) redirect(metaPortfolioPath(workspace,'page-required'))
  const budget = await ctx.db.rpc('take_meta_page_budget',{wid:workspace})
  if (!budget.data) redirect(metaPortfolioPath(workspace,'rate'))
  const args = {wid:workspace,actor_id:ctx.user}
  let label:string|undefined
  let token:string|null=null
  let revision=selected
  if (network!=='tiktok') {
    const config = (await socialApps()).meta
    if (!config) redirect(metaPortfolioPath(workspace,'setup'))
    const authorization = await admin.rpc('get_meta_graph_token',args)
    const record = authorization.data?.[0]
    if (!record || (record.expires_at && Date.parse(record.expires_at)<=Date.now())) redirect(metaPortfolioPath(workspace,'expired'))
    revision=record.revision
    try {
      if (network==='meta_ads') {
        const {ads}=await listMetaAccounts(config,record.user_token)
        const ad=ads.rows.find(account=>account.id===selected)
        if (ad) label=ad.name||'Ad account '+ad.id
      } else {
        const pages=await listManagedPages(config,record.user_token)
        const page=pages.find(p=>network==='instagram'?p.instagram?.id===selected:p.id===selected)
        if (page) {
          label=network==='instagram'?page.instagram?.username||page.name:page.name
          if (network==='facebook') token=page.token
        }
      }
    } catch (error) {
      redirect(metaPortfolioPath(workspace,error instanceof MetaGraphError && error.reason==='rate'?'rate':'failed'))
    }
    if (!label) redirect(metaPortfolioPath(workspace,'page-unavailable'))
  }
  const saved=await admin.rpc('social_connect',{...args,network,revision_id:revision,
    external_key:selected,label:label??'',page_token:token})
  if (!saved.data) redirect(metaPortfolioPath(workspace,saved.error?.code==='42501' ? 'mapping-taken' : 'mapping-failed'))
  redirect(metaPortfolioPath(workspace,'mapped')+'&account='+saved.data)
}

export async function manageCompanyAccount(workspace:string,account:string,form:FormData) {
  const ctx=await requireWorkspaceFeature(workspace,'portfolio','full')
  if (!sourceAdmins.includes(ctx.role) || !z.uuid().safeParse(account).success) notFound()
  const command=z.enum(['disconnect','refresh','cancel']).safeParse(form.get('command')).data
  if (!command) notFound()
  if (command==='disconnect') {
    const admin=metaDatabase()
    if (!admin) redirect(metaPortfolioPath(workspace,'setup'))
    const result=await admin.rpc('social_disconnect',{wid:workspace,account,actor_id:ctx.user})
    if (result.error) redirect(metaPortfolioPath(workspace,'change-failed'))
    const grant=tiktokCredential.safeParse(result.data).data
    if (grant) {
      const config=(await socialApps()).tiktok
      if (!config) redirect(metaPortfolioPath(workspace,'tiktok-revoke'))
      try { await revokeTikTok(config,grant.access_token) }
      catch { redirect(metaPortfolioPath(workspace,'tiktok-revoke')) }
    }
    redirect(metaPortfolioPath(workspace,'removed'))
  }
  const result=await ctx.db.rpc('social_control',{wid:workspace,account,command})
  redirect(metaPortfolioPath(workspace,result.data?(command==='cancel'?'paused':'queued'):'change-failed')+'&account='+account)
}

export async function linkAccountClient(workspace:string,account:string,form:FormData) {
  const ctx=await requireWorkspaceFeature(workspace,'portfolio','full')
  const client=z.union([z.literal(''),z.uuid()]).safeParse(form.get('client'))
  if (!sourceAdmins.includes(ctx.role) || !z.uuid().safeParse(account).success || !client.success) notFound()
  const {error}=await ctx.db.rpc('link_client',{wid:workspace,kind:'social',record:account,client:client.data || null})
  const failure=error && ({PT429:'rate',P0002:'client-gone','42501':'client-denied'}[error.code] ?? 'client-failed')
  redirect(metaPortfolioPath(workspace,failure || 'client-saved')+'&account='+account+(failure ? '' : '#account-clients'))
}

export async function disconnectPortfolio(workspace: string) {
  const ctx = await requireWorkspaceFeature(workspace,'portfolio','full')
  if (!sourceAdmins.includes(ctx.role)) notFound()
  const { error } = await ctx.db.rpc('disconnect_meta_portfolio', { wid: workspace })
  redirect(metaPortfolioPath(workspace, error ? (error.code === 'PT429' ? 'rate' : 'failed') : 'disconnected'))
}

export async function saveSocialApp(wid:string,network:'meta'|'tiktok',form:FormData) {
  const ctx=await requireWorkspaceFeature(wid,'integrations','full')
  if (!ctx.platformAdmin || !ctx.features.includes('portfolio') || ctx.sectionLevels.portfolio!=='full'
    || !['meta','tiktok'].includes(network)) notFound()
  const finish=(state:string):never=>redirect(workspaceViewPath(wid,'integrations')+'?setup='+network+'&social='+state+'#meta')
  const service=metaDatabase()
  if (!service || managedApp(network)) return finish('managed')
  const key=network==='meta'?/^\d{5,32}$/:/^[A-Za-z0-9_-]{4,128}$/
  const data=z.object({app_key:z.string().trim().regex(key),app_secret:z.string().trim().regex(/^[!-~]{8,512}$/),
    revision:z.union([z.literal(''),z.uuid()]),confirm:z.literal('on')}).safeParse(Object.fromEntries(form))
  if (!data.success) return finish('invalid')
  const {app_key,app_secret,revision}=data.data
  const {error}=await service.rpc('save_social_app',{actor:ctx.user,network,app_key,app_secret,expected:revision||null})
  if (error) return finish(error.code==='PT409'?'stale':error.code==='PT422'?'in-use':'failed')
  finish(network)
}
