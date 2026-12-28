'use server'

import { notFound } from 'next/navigation'
import { serviceDatabase } from '@/lib/supabase'
import { workspaceClassifierSchema } from '@/modules/listening/classify'
import { classificationProviderNames } from '@/modules/listening/work-classification'
import { taskOperators } from './contracts'
import { chartPeriod, reportingDays, type PeriodQuery } from './command-center-period'
import { commandCenterAnalytics } from './command-center-data'
import { advisorSettingsSchema, guidanceSchema, type AdvisorSettings, managementAdviceCandidates, resolveManagementAdvice, type ManagementAdviceResult } from './management-advice'
import { buildManagementKpis, managementEvidence, managementKpiReportSchema } from './management-evidence'
import { requireWorkspace } from './session'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

async function readSettings(ctx: Context) {
  const { data, error } = await ctx.db.rpc('management_advisor_settings',{
    wid:ctx.workspace.id, next_instructions:null, next_criteria:null, next_priority:null,
  })
  if (error && ['42883','PGRST202'].includes(error.code)) return null
  return error ? undefined : advisorSettingsSchema.safeParse(data).data
}

async function settingsEditor(wid:string) {
  const ctx = await requireWorkspace(wid)
  if ((ctx.role!=='owner' && ctx.role!=='admin') || !ctx.features.includes('tasks') || ctx.sectionLevels.tasks!=='full') notFound()
  return ctx
}

type SettingsResult = { settings:AdvisorSettings; message:string } | { error:string }

export async function editAdvisorSettings(wid:string, form:FormData):Promise<SettingsResult> {
  const ctx = await settingsEditor(wid)
  const intent = form.get('intent')
  if (intent==='save') {
    const input = guidanceSchema.safeParse(Object.fromEntries(form)).data
    if (!input) return {error:'Check the priority and length of your instructions.'}
    const response = await ctx.db.rpc('management_advisor_settings',{
      wid, next_instructions:input.instructions, next_criteria:input.criteria, next_priority:input.priority,
    })
    const settings = !response.error && advisorSettingsSchema.safeParse(response.data).data
    return settings ? {settings,message:'Instructions saved for this workspace.'} : {error:'Could not save instructions. Try again.'}
  }
  if (intent==='enable' || intent==='pause') {
    const {error} = await ctx.db.rpc('management_advisor_pilot',{wid,next_enabled:intent==='enable'})
    if (error) return {error:'KPI evidence could not be updated. Try again.'}
  }
  const settings = await readSettings(ctx)
  if (settings===null) return {error:'Install the advisor settings migration to configure guidance.'}
  if (!settings) return {error:'Could not load advisor settings. Try again.'}
  return {settings,message:intent==='load' ? '' : 'KPI evidence updated.'}
}

export async function generateManagementAdvice(wid: string, query: PeriodQuery): Promise<ManagementAdviceResult> {
  const ctx = await requireWorkspace(wid)
  if (!taskOperators.includes(ctx.role) || !ctx.features.includes('tasks')) notFound()

  const period = chartPeriod(query)
  // All reads use the authenticated session. The KPI RPC rechecks permissions and
  // resolves current department and reporting membership before returning any facts.
  const [{data:analytics}, evidenceResult, guidance] = await Promise.all([
    commandCenterAnalytics(ctx, period),
    ctx.db.rpc('management_advisor_period', { wid: ctx.workspace.id, ...reportingDays(period) }),
    readSettings(ctx),
  ])
  if (guidance===undefined) return {error:'Could not verify workspace guidance. Try again.'}
  const report = evidenceResult && !evidenceResult.error ? managementKpiReportSchema.safeParse(evidenceResult.data).data : null
  const kpis = report ? buildManagementKpis(report) : []
  const evidence = analytics ? managementEvidence(analytics) : []
  if (!analytics && !report) return { error: 'Team analytics are temporarily unavailable. Try again later.' }
  if (!report && !evidence.length) return { error: 'There is no activity in your current scope to review yet.' }

  const kpiNotice = evidenceResult && evidenceResult.data!==false && !report ? 'KPI evidence is temporarily unavailable.' : undefined
  const fallback = (reason?: string) => resolveManagementAdvice(kpis, evidence, undefined, undefined,
    [kpiNotice, reason].filter(Boolean).join(' ') || undefined, guidance ?? undefined)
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
  }, classificationProviderNames[provider], undefined, guidance ?? undefined)
  return { ...result, notice: [kpiNotice, result.notice].filter(Boolean).join(' ') || undefined }
}
