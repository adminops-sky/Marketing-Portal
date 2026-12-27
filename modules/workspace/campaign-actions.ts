'use server'

import { socialApps } from '@/modules/meta/app-config'
import { revalidatePath } from 'next/cache'
import { notFound, redirect } from 'next/navigation'
import { z } from 'zod'
import { listMetaCampaigns, metaAdAccountId, MetaGraphError, metaUserToken } from '@/modules/meta/graph'
import { metaGraphVersion } from '@/modules/meta/oauth'
import { metaDatabase } from '@/modules/meta/server'
import { campaignManagers, sourceAdmins } from './contracts'
import { campaignDetails } from './inputs'
import { workspaceViewPath } from './navigation'
import { requireWorkspaceFeature } from './session'

export async function changeCampaign(wid:string,cid:string,filters:Record<string,string>,form:FormData) {
  const {db,role} = await requireWorkspaceFeature(wid,'campaigns','editor')
  if (!campaignManagers.includes(role)) notFound()
  const path = workspaceViewPath(wid,'campaigns')
  const finish = (notice:string): never => redirect(path+'?'+new URLSearchParams({...filters,notice})+'#campaign-'+cid)
  const step = z.enum(['edit','start','stop']).safeParse(form.get('operation'))
  if (!step.success || !z.uuid().safeParse(cid).success) return finish('invalid')
  const values = campaignDetails.safeParse(Object.fromEntries(form))
  if (step.data==='edit' && !values.success) return finish('invalid')
  const {data,error} = await db.rpc('change_campaign',{
    wid,cid,operation:step.data,label:values.data?.name ?? '',goal:values.data?.objective ?? '',
    first_day:values.data?.starts_on ?? null,last_day:values.data?.ends_on ?? null,
  })
  if (error) return finish(({PGRST202:'migration',PT429:'rate','42501':'permission','23514':'invalid'} as Record<string,string>)[error.code] ?? 'server')
  if (!data) return finish('state')
  revalidatePath(path)
  finish(step.data==='start'?'campaignStarted':step.data==='stop'?'campaignStopped':'saved')
}

export async function importCampaignsFromMeta(wid:string,form:FormData) {
  const ctx = await requireWorkspaceFeature(wid,'campaigns','editor')
  if (!sourceAdmins.includes(ctx.role) || !ctx.features.includes('portfolio') || !ctx.features.includes('projects')) notFound()
  const path = workspaceViewPath(wid,'campaigns')
  const finish = (notice:string): never => redirect(path+'?'+new URLSearchParams({notice}))
  const input = z.object({
    account:metaAdAccountId,project_id:z.uuid(),token:z.union([z.literal(''),metaUserToken]),
  }).safeParse(Object.fromEntries(form))
  if (!input.success) return finish('invalid')
  const admin = metaDatabase()
  if (!admin) return finish('metaAdsUnavailable')
  const budget = await ctx.db.rpc('take_meta_page_budget',{wid})
  if (budget.error || !budget.data) return finish(budget.error?'metaAdsUnavailable':'rate')

  let token = input.data.token
  const oauth = !token ? (await socialApps()).meta : null
  if (!token) {
    if (!oauth) return finish('metaAdsToken')
    const authorization = await admin.rpc('get_meta_graph_token',{wid,actor_id:ctx.user})
    if (authorization.error) return finish('metaAdsUnavailable')
    const row = authorization.data?.[0]
    if (!row || (row.expires_at && Date.parse(row.expires_at)<=Date.now())) return finish('metaAdsToken')
    token = row.user_token
  }

  let batch
  try {
    batch = await listMetaCampaigns(oauth ?? {version:metaGraphVersion(process.env.META_GRAPH_VERSION)},input.data.account,token)
  } catch (failure) {
    if (failure instanceof MetaGraphError) {
      if (failure.reason==='rate') return finish('rate')
      if (failure.reason==='access' || failure.reason==='expired') return finish('metaAdsToken')
    }
    return finish('metaAdsUnavailable')
  }
  if (!batch.rows.length) return finish('metaNoNewCampaigns')
  const {data,error} = await admin.rpc('import_meta_campaigns',{wid,actor_id:ctx.user,pid:input.data.project_id,
    account_id:input.data.account,campaign_rows:batch.rows})
  if (error) return finish(error.code==='PGRST202'?'migration':error.code==='23503'?'reference':'server')
  revalidatePath(path)
  finish(batch.truncated?'metaImportLimit':data?'metaImported':'metaNoNewCampaigns')
}
