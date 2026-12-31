'use server'

import { notFound, redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { sourceAdmins } from '@/modules/workspace/contracts'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { requireWorkspaceFeature } from '@/modules/workspace/session'
import { aiProviders } from '@/modules/listening/classify'
import { classifyPendingSignals } from '@/modules/listening/classification-backlog'
import { endUnusedConsents } from './consents'

const credentialProviders = ['scrapecreators','creatorcrawl','gemini','openai','anthropic'] as const

async function integrationAdmin(workspace: string) {
  const ctx = await requireWorkspaceFeature(workspace,'integrations','full')
  if (!sourceAdmins.includes(ctx.role)) notFound()
  return { ctx, db:ctx.db, target:workspaceViewPath(workspace,'integrations') }
}

export async function selectSignalProvider(wid:string,form:FormData) {
  const { ctx, db, target } = await integrationAdmin(wid)
  const provider = z.enum(aiProviders).safeParse(form.get('provider'))
  if (!provider.success) redirect(target+'?classificationNotice=invalid#classification')
  const {error} = await db.rpc('set_signal_ai_provider',{wid,provider_name:provider.data})
  let notice = error ? ({PGRST202:'migration',PT429:'rate','42501':'permission','23514':'classificationKeyRequired'} as Record<string,string>)[error.code] ?? 'server' : 'classificationProviderSaved'
  if (!error && provider.data !== 'off' && ctx.listeningWrite) {
    const outcome = await classifyPendingSignals(ctx)
    if (outcome === 'classificationBatchSaved') notice = outcome
    if (outcome === 'classificationUnavailable') notice = 'classificationSavedWithError'
  }
  revalidatePath('/w/'+wid,'layout')
  redirect(target+'?classificationNotice='+notice+'#classification')
}

export async function runSignalClassification(wid:string, form:FormData) {
  const {ctx,target} = await integrationAdmin(wid)
  const notice = await classifyPendingSignals(ctx,form.get('mode')==='test')
  revalidatePath('/w/'+wid,'layout')
  redirect(target+'?classificationNotice='+notice+'#classification')
}

export async function credentialAction(workspace: string, form: FormData) {
  const { ctx, db, target } = await integrationAdmin(workspace)
  const provider = z.enum(credentialProviders).safeParse(form.get('provider'))
  if (!provider.success) redirect(target+'?notice=invalid')
  const classifier = provider.data !== 'scrapecreators' && provider.data !== 'creatorcrawl'
  const finish = (notice:string) => redirect(target+(classifier ? '?classificationNotice='+notice+'#classification' : '?setup='+provider.data+'&notice='+notice))
  const removal = form.get('operation') === 'remove'
  if (removal && form.get('confirm') !== 'yes') finish('invalid')
  const result = removal
    ? await db.rpc('remove_workspace_credential',{wid:workspace,provider_name:provider.data})
    : await save(provider.data)
  if (result.error) finish(({PGRST202:'migration',PT429:'rate','42501':'permission','23514':'credential'} as Record<string,string>)[result.error.code] ?? 'server')
  if (classifier && !removal && ctx.listeningWrite) {
    const active = await db.rpc('signal_ai_provider',{wid:workspace})
    if (active.data === provider.data) {
      const outcome = await classifyPendingSignals(ctx)
      revalidatePath('/w/'+workspace,'layout')
      if (outcome === 'classificationBatchSaved') finish(outcome)
      if (outcome === 'classificationUnavailable') finish('classificationSavedWithError')
      finish('classificationActiveKeySaved')
    }
  }
  revalidatePath('/w/'+workspace,'layout')
  finish(classifier ? (removal ? 'classificationKeyRemoved' : 'classificationKeySaved') : 'saved')

  async function save(providerName: typeof credentialProviders[number]) {
    const secret = z.string().trim().min(8).max(2048).safeParse(form.get('secret'))
    if (!secret.success) return finish('invalid')
    return db.rpc('save_workspace_credential',{
      wid:workspace,provider_name:providerName,app_identifier:null,
      secret_value:secret.data,
    })
  }
}

export async function revokeConnector(workspace: string, form: FormData) {
  // Connecting needs only an open section, and the database lets everybody end their own connection.
  const { db } = await requireWorkspaceFeature(workspace,'integrations')
  const target = workspaceViewPath(workspace,'integrations')+'?setup=mcp'
  const grant = z.object({client_identifier:z.string().max(220),resource:z.string().max(300)}).safeParse(Object.fromEntries(form))
  if (!grant.success) redirect(target+'&notice=invalid')
  const {error} = await db.rpc('revoke_agent_workspace',{wid:workspace,...grant.data})
  if (error) redirect(target+'&notice=server')
  // Ends the sign-in of the agent too, unless it still has another workspace. If this fails, the consent page repeats it.
  await endUnusedConsents(db)
  redirect(target+'&notice=saved')
}

export async function setConnectorManagement(workspace: string, form: FormData) {
  const { db, target } = await integrationAdmin(workspace)
  const grant = z.object({
    client_identifier:z.string().min(1).max(220), resource:z.string().min(1).max(300), mode:z.enum(['read','manage']),
  }).safeParse(Object.fromEntries(form))
  if (!grant.success) redirect(target+'?setup=mcp&notice=invalid#mcp')
  const {client_identifier,resource,mode}=grant.data
  const {error} = await db.rpc('set_agent_workspace_management',{
    wid:workspace,client_identifier,resource,enabled:mode==='manage',
  })
  const notice = error ? ({'42501':'permission',P0002:'connectorExpired',PGRST202:'migration'} as Record<string,string>)[error.code] ?? 'server'
    : mode==='manage' ? 'connectorManagementEnabled' : 'connectorManagementDisabled'
  redirect(target+'?setup=mcp&notice='+notice+'#mcp')
}

export async function updateCreditLimit(wid: string, form: FormData) {
  const { db, target } = await integrationAdmin(wid)
  const back = target+'?setup='+(credentialProviders.find(name=>name===form.get('provider')) ?? 'credits')+'&notice='
  const rawQuota = z.string().regex(/^\d{1,10}$/).transform(Number).pipe(z.int().min(0).max(2147483647))
  const input = z.discriminatedUnion('period',[
    z.object({ period:z.literal('daily'), provider:z.enum(['scrapecreators','creatorcrawl']), quota:rawQuota.pipe(z.number().max(1000)) }),
    z.object({ period:z.literal('monthly'), account:z.union([z.literal(''),z.uuid()]), quota:rawQuota }),
  ]).safeParse(Object.fromEntries(form))
  if (!input.success) redirect(back+'invalid')
  const budget = await db.rpc('take_workspace_budget',{wid,operation_name:'mutation'})
  if (budget.error || !budget.data) redirect(back+(budget.error ? 'server' : 'rate'))
  const { error } = input.data.period==='daily'
    ? await db.rpc('set_collection_credit_limit',{wid,provider_name:input.data.provider,credits:input.data.quota})
    : await db.rpc('set_collection_monthly_quota',{wid,aid:input.data.account || null,quota:input.data.quota})
  if (error) redirect(back+(error.code==='PT429' ? 'rate' : 'server'))
  revalidatePath('/w/'+wid,'layout')
  redirect(back+'saved')
}
