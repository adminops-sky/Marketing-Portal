'use server'

import { notFound } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { serviceDatabase } from '@/lib/supabase'
import { workspaceClassifierSchema } from '@/modules/listening/classify'
import { classificationProviderNames } from '@/modules/listening/work-classification'
import { taskOperators } from './contracts'
import { chartPeriod, reportingDays, type PeriodQuery } from './command-center-period'
import { commandCenterAnalytics } from './command-center-data'
import { managementAdviceCandidates, resolveManagementAdvice, type ManagementAdviceResult } from './management-advice'
import { buildManagementKpis, managementEvidence, managementKpiReportSchema } from './management-evidence'
import { requireWorkspace } from './session'

export async function changeManagementKpiPilot(wid:string,enabled:boolean) {
  const ctx = await requireWorkspace(wid)
  if ((ctx.role!=='owner' && ctx.role!=='admin') || !ctx.features.includes('tasks')) notFound()
  const {error} = await ctx.db.rpc('management_advisor_pilot',{wid:ctx.workspace.id,next_enabled:enabled})
  if (error) return 'KPI evidence could not be updated. Try again.'
  revalidatePath('/w/'+wid)
  return null
}

export async function generateManagementAdvice(wid: string, query: PeriodQuery): Promise<ManagementAdviceResult> {
  const ctx = await requireWorkspace(wid)
  if (!taskOperators.includes(ctx.role)) notFound()

  const period = chartPeriod(query)
  // Both RPCs use the authenticated session. The KPI RPC rechecks permissions and
  // resolves current department and reporting membership before returning any facts.
  const [analytics, evidenceResult] = await Promise.all([
    commandCenterAnalytics(ctx, period),
    ctx.features.includes('tasks') ? ctx.db.rpc('management_advisor_period', { wid: ctx.workspace.id, ...reportingDays(period) }) : null,
  ])
  const report = evidenceResult && !evidenceResult.error ? managementKpiReportSchema.safeParse(evidenceResult.data).data : null
  const kpis = report ? buildManagementKpis(report) : []
  const evidence = analytics ? managementEvidence(analytics) : []
  if (!analytics && !report) return { error: 'Team analytics are temporarily unavailable. Try again later.' }
  if (!report && !evidence.length) return { error: 'There is no activity in your current scope to review yet.' }

  const kpiNotice = evidenceResult && evidenceResult.data!==false && !report ? 'KPI evidence is temporarily unavailable.' : undefined
  const fallback = (reason?: string) => resolveManagementAdvice(kpis, evidence, undefined, undefined,
    [kpiNotice, reason].filter(Boolean).join(' ') || undefined)
  if (!managementAdviceCandidates(kpis, evidence).length) return fallback()

  const service = serviceDatabase()
  if (!service) return fallback('AI service unavailable.')
  const configuration = await service.rpc('worker_signal_classification', { wid: ctx.workspace.id })
  const settings = workspaceClassifierSchema.safeParse(configuration.data).data
  if (!settings || configuration.error) return fallback('AI settings unavailable.')
  const { provider, key } = settings
  if (provider === 'off' || !key) return fallback('No AI provider configured.')

  const budget = await ctx.db.rpc('take_workspace_budget', { wid: ctx.workspace.id, operation_name: 'mutation' })
  if (budget.error || !budget.data) return fallback('AI request unavailable. Try again later.')
  const result = await resolveManagementAdvice(kpis, evidence, {
    provider, key, model: provider === 'gemini' ? process.env.GEMINI_MODEL || undefined : undefined,
  }, classificationProviderNames[provider])
  return { ...result, notice: [kpiNotice, result.notice].filter(Boolean).join(' ') || undefined }
}
