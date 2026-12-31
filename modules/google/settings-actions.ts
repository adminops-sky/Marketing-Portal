'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { requireWorkspaceFeature } from '@/modules/workspace/session'
import { googleHistoryDays, googlePrioritiesLimit, googleRefreshHours, googleResourceFields, type GoogleResource, type GoogleSource } from './contracts'
import { GoogleError, googleSyncDiagnostic } from './oauth'
import { asGoogleSource } from './report-presentation'
import { disconnectGoogle, discoverGoogleResources, removeGoogleMapping, saveGoogleMapping, setGoogleMappingSync, setGoogleWorkspaceEnabled } from './server'
import { syncGoogleClient } from './sync'

const resourceIdSchema = z.string().trim().min(1).max(2048)
const managerSchema = z.string().trim().regex(/^(?:[0-9]{10}|[0-9]{3}-[0-9]{3}-[0-9]{4})?$/)
const mappingSchema = z.object({
  resourceId: resourceIdSchema,
  managerId: managerSchema.optional(),
  historyDays: z.coerce.number().int().min(googleHistoryDays.min).max(googleHistoryDays.max),
  refreshHours: z.coerce.number().int().min(googleRefreshHours.min).max(googleRefreshHours.max),
  priorities: z.string().trim().max(googlePrioritiesLimit),
})

export type GoogleMappingFormState = {
  error?: string
  fields?: Partial<Record<'resource' | 'manager' | 'history' | 'refresh' | 'priorities', string>>
  saved?: 'verified' | 'staged'
  discoveries?: { resources: GoogleResource[]; managerId: string }
}

function refreshGoogleViews(workspace: string) {
  revalidatePath(`/w/${workspace}`, 'layout')
}

export async function editGoogleMapping(
  workspace: string,
  clientId: string,
  source: GoogleSource,
  previous: GoogleMappingFormState,
  form: FormData,
): Promise<GoogleMappingFormState> {
  const ctx = await requireWorkspaceFeature(workspace, 'integrations', 'full')
  const managerId = source === 'ads' ? form.get('manager') : ''
  const manager = managerSchema.safeParse(managerId)
  if (!z.uuid().safeParse(clientId).success || !asGoogleSource(source)) return { error: 'Choose a client and a Google source.' }
  const discoveries = previous.discoveries
  if (!manager.success) return { discoveries, fields: { manager: 'Enter a 10-digit Google Ads manager ID, or leave it empty.' } }
  const discover = form.get('intent') === 'discover'
  try {
    if (discover) {
      const resources = await discoverGoogleResources(ctx, source, manager.data || undefined)
      return { discoveries: { resources, managerId: manager.data } }
    }
    const mapping = mappingSchema.safeParse({
      resourceId: form.get('resource'), managerId: manager.data || undefined,
      historyDays: form.get('history'), refreshHours: form.get('refresh'), priorities: form.get('priorities'),
    })
    if (!mapping.success) {
      const issues = z.flattenError(mapping.error).fieldErrors
      return { discoveries, fields: {
        resource: issues.resourceId && googleResourceFields[source].hint,
        history: issues.historyDays && `Enter a whole number from ${googleHistoryDays.min} to ${googleHistoryDays.max} days.`,
        refresh: issues.refreshHours && `Enter a whole number from ${googleRefreshHours.min} to ${googleRefreshHours.max} hours.`,
        priorities: issues.priorities && `Use ${googlePrioritiesLimit} characters or fewer.`,
      } }
    }
    const result = await saveGoogleMapping(ctx, { ...mapping.data, clientId, source })
    refreshGoogleViews(workspace)
    return { discoveries, saved: result.verified ? 'verified' : 'staged' }
  } catch (error) {
    if (error instanceof GoogleError) {
      if (error.code === 'invalid' && !discover) return { discoveries, fields: { resource: googleResourceFields[source].hint } }
      return { discoveries, error: error.message }
    }
    return { discoveries, error: discover ? 'Resources could not load. Try again.' : 'The client resource could not be saved. Try again.' }
  }
}

export async function updateGoogleIntegration(workspace: string, form: FormData) {
  const ctx = await requireWorkspaceFeature(workspace, 'integrations', 'full')
  const source = asGoogleSource(form.get('source'))
  const sync = z.uuid().safeParse(form.get('mapping'))
  const client = z.uuid().safeParse(form.get('client'))
  const operation = form.get('operation')
  let outcome = 'settingsSaved'
  let syncDiagnostic:string|undefined
  try {
    if (operation === 'enable' || operation === 'disable') {
      await setGoogleWorkspaceEnabled(ctx, operation === 'enable')
    } else if (operation === 'disconnect' && source) {
      await disconnectGoogle(ctx, source)
      outcome = 'disconnected'
    } else if ((operation === 'pause' || operation === 'resume') && sync.success) {
      await setGoogleMappingSync(ctx, sync.data, operation === 'resume')
      outcome = operation === 'resume' ? 'resumed' : 'paused'
    } else if (operation === 'remove' && sync.success) {
      await removeGoogleMapping(ctx, sync.data)
      outcome = 'removed'
    } else if (operation === 'sync' && source && sync.success && client.success) {
      const result = await syncGoogleClient(ctx,client.data,source,sync.data)
      outcome = result==='ready' ? 'syncSaved' : result==='idle' ? 'syncWaiting' : 'syncFailed'
    } else {
      outcome = 'settingsError'
    }
    refreshGoogleViews(workspace)
  } catch (error) {
    if (operation==='sync' && error instanceof GoogleError) {
      if (googleSyncDiagnostic(error.code)) syncDiagnostic=error.code
      refreshGoogleViews(workspace)
    }
    outcome = syncDiagnostic ? 'syncFailed'
      : operation==='sync' && error instanceof GoogleError && error.code==='migration' ? 'syncMigration'
      : operation==='sync' && error instanceof GoogleError && error.code==='rate' ? 'syncRate' : 'settingsError'
  }
  const query = new URLSearchParams({ google: outcome })
  if (syncDiagnostic) query.set('googleIssue', syncDiagnostic)
  if (source) query.set('googleSource', source)
  if (sync.success) query.set('googleMapping',sync.data)
  if (client.success) query.set('googleClient', client.data)
  redirect(workspaceViewPath(workspace, 'integrations') + '?' + query.toString() + '#google')
}
