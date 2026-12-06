'use server'

import { notFound } from 'next/navigation'
import { serviceDatabase } from '@/lib/supabase'
import { requireWorkspaceFeature } from '@/modules/workspace/session'
import { signalSentimentLabel } from './signal-sentiment'
import { workspaceClassifierSchema } from './classify'
import { draftMarketingAdvice, type MarketingAdviceState } from './marketing-advice'
import { classificationProviderNames } from './work-classification'

export async function generateMarketingAdvice(wid:string): Promise<MarketingAdviceState> {
  const ctx = await requireWorkspaceFeature(wid,'listening','editor')
  if (!ctx.listeningWrite) notFound()
  const service = serviceDatabase()
  const unavailable = {error:'Marketing advice is temporarily unavailable. Try again.'}
  if (!service) return unavailable

  const [groups,configuration,sentiments] = await Promise.all([
    ctx.db.rpc('listening_breakdown',{wid}),
    service.rpc('worker_signal_classification',{wid}),
    ctx.db.rpc('signal_sentiment_catalog',{wid}),
  ])
  const settings = workspaceClassifierSchema.safeParse(configuration.data).data
  if (groups.error || !settings) return unavailable
  if (!groups.data.length) return {error:'Collect signals before generating marketing advice.'}
  const provider = settings.provider
  const key = settings.key
  if (provider==='off' || !key) return {error:'A workspace owner or admin must save and select an AI provider.',setup:true}

  const budget = await ctx.db.rpc('take_workspace_budget',{wid,operation_name:'mutation'})
  if (budget.error) return unavailable
  if (!budget.data) return {error:'The workspace request limit was reached. Wait a minute and try again.'}
  const names = new Map(sentiments.data?.map(row=>[row.code,row.name]))
  const evidence = groups.data.map(row=>({...row,sentimentLabel:signalSentimentLabel(row.sentiment,names)}))
  const suggestions = await draftMarketingAdvice(evidence,{provider,key,model:provider==='gemini' ? process.env.GEMINI_MODEL : undefined})
  if (!suggestions.length) return {error:'The AI provider returned no usable advice. Check the provider settings or try again.'}
  return {providerName:classificationProviderNames[provider],suggestions}
}
