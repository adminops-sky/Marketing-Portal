import 'server-only'

import { createHash } from 'node:crypto'
import { cache } from 'react'
import { cachedAnalytics } from './report-cache'
import { z } from 'zod'
import { serviceDatabase } from '@/lib/supabase'
import { clientList } from '@/modules/workspace/client-data'
import type { requireWorkspace } from '@/modules/workspace/session'
import {
  googleHistoryDays, googlePrioritiesLimit, googleRefreshHours, googleSources, type GoogleClient, type GoogleDateRange,
  type GoogleMapping, type GoogleMappingInput, type GoogleReport, type GoogleReportPeriod,
  type GoogleSettings, type GoogleSource,
} from './contracts'
import { decryptGoogleCredential, encryptGoogleCredential, getGoogleConfig, GoogleError, googleOAuthSetup, googleSyncSecret, googleSyncDiagnostic, refreshGoogleAccess, type GoogleConfig } from './oauth'
import { googleGaPeriod, googleGaPeriodDetails, googleResourceId, listGoogleResources, normalizeGoogleManager, verifyGoogleResource } from './providers'
import { addGoogleDays, comparisonRange, googleRangeLength, presentMetrics, sumMetrics } from './report-math'

type GoogleContext = Awaited<ReturnType<typeof requireWorkspace>>
type Service = NonNullable<ReturnType<typeof serviceDatabase>>

const grantSchema = z.object({ciphertext:z.string(),revision:z.uuid()})
const mappingStatuses = z.enum(['pending','unverified','ready','permission','delayed','failed','disconnected'])
const baseColumns = 'id,client_id,source,resource_id,resource_name,manager_id,timezone,currency,history_days,refresh_hours,priorities,sync_enabled,status,last_success_at'
const columns = `${baseColumns},last_error_code,last_request_id` as const

/** Can be sent before the workspace is known. Read the answer through `getGoogleReportState`. */
export const googleStateRead = cache(async (db:GoogleContext['db'],wid:string) =>
  db.from('google_report_settings').select('enabled').eq('workspace_id',wid).abortSignal(AbortSignal.timeout(8000)).maybeSingle())

function googleSchemaMissing(code?:string) {
  return code==='PGRST202' || code==='PGRST205' || code==='42P01' || code==='42883'
}

export const getGoogleReportState = cache(async (ctx:GoogleContext) => {
  const {data,error} = await googleStateRead(ctx.db,ctx.workspace.id)
  if (error) return googleSchemaMissing(error.code)?'migration':'error'
  return ctx.features.includes('accounts') && ctx.features.includes('google_reports') && data?.enabled===true?'enabled':'disabled'
})

export const getGoogleReportAccess = cache(async (ctx:GoogleContext) =>
  canManageGoogle(ctx) || await getGoogleReportState(ctx)==='enabled')

export function canManageGoogle(ctx:GoogleContext) {
  return (ctx.role==='owner' || ctx.role==='admin') && ctx.features.includes('integrations') && ctx.sectionLevels.integrations==='full'
}

function requireManager(ctx:GoogleContext) {
  if (!canManageGoogle(ctx)) throw new GoogleError('forbidden')
}

function workerDatabase() {
  const db = serviceDatabase()
  if (!db) throw new GoogleError('setup')
  return db
}

function mappingError(code: string) {
  if (googleSchemaMissing(code)) return new GoogleError('migration')
  if (code === 'PT409') return new GoogleError('changed')
  if (code === 'PT429') return new GoogleError('rate')
  if (code === '42501') return new GoogleError('forbidden')
  if (code === '23514' || code === '22P02') return new GoogleError('invalid')
  return new GoogleError('unavailable')
}

/** The clients this person can open. Their reports follow the same rule. */
export const getGoogleClients = cache(async (ctx:GoogleContext):Promise<GoogleClient[]> => {
  if (!ctx.features.includes('accounts')) return []
  const {data,error} = await clientList(ctx)
  if (error) throw new GoogleError('unavailable')
  return data.clients.filter(({status})=>status!=='ended').map(({id,name})=>({id,name}))
})

type MappingRecord = {
  id:string;client_id:string;source:string;resource_id:string;resource_name:string;manager_id:string|null;timezone:string|null;
  currency:string|null;history_days:number;refresh_hours:number;priorities:string;sync_enabled:boolean;status:string;last_success_at:string|null;last_error_code?:string|null;last_request_id?:string|null
}

function toMapping(row:MappingRecord):GoogleMapping {
  return {
    diagnostic:googleSyncDiagnostic(row.last_error_code) ?? null,requestId:row.last_request_id ?? null,
    id:row.id,clientId:row.client_id,source:z.enum(googleSources).parse(row.source),
    resourceId:row.resource_id,resourceName:row.resource_name,managerId:row.manager_id,timezone:row.timezone,
    currency:row.currency,historyDays:row.history_days,refreshHours:row.refresh_hours,priorities:row.priorities,
    syncEnabled:row.sync_enabled,status:row.sync_enabled?mappingStatuses.parse(row.status):'paused',lastSuccessAt:row.last_success_at,
  }
}

// Old mappings have no sync diagnostics. Both projections use the same RLS client and filters.
async function readMappings(ctx:GoogleContext, scope:{after?:string;limit:number}|{client:string;source:GoogleSource}) {
  const read=<T extends typeof columns|typeof baseColumns>(fields:T)=>{
    const query=ctx.db.from('google_report_mappings').select(fields).eq('workspace_id',ctx.workspace.id)
    const filtered='client' in scope
      ? query.eq('client_id',scope.client).eq('source',scope.source).order('resource_name').order('id')
      : query.in('source',[...googleSources]).order('id').limit(scope.limit)
    if ('after' in scope && scope.after) filtered.gt('id',scope.after)
    return filtered.abortSignal(AbortSignal.timeout(8000))
  }
  const current=await read(columns)
  const response=current.error && ['42703','PGRST204'].includes(current.error.code) ? await read(baseColumns) : current
  if (response.error) throw mappingError(response.error.code)
  return response.data.map(toMapping)
}

export async function getGoogleSettings(ctx:GoogleContext):Promise<GoogleSettings> {
  requireManager(ctx)
  const wid = ctx.workspace.id
  const service = serviceDatabase()
  const config = getGoogleConfig()
  const secret = googleSyncSecret()
  const [settings,grants,clients,worker] = await Promise.all([
    googleStateRead(ctx.db,wid),ctx.db.rpc('google_grant_statuses',{wid}).abortSignal(AbortSignal.timeout(8000)),getGoogleClients(ctx),
    service && config && secret ? service.rpc('google_worker_configured',{
      expected_origin:config.origin, secret_digest:createHash('sha256').update(secret).digest('hex'),
    }).abortSignal(AbortSignal.timeout(4000)) : null,
  ])
  if (settings.error || grants.error) throw new GoogleError('unavailable')
  // Earlier servers can also return archived provider grants. Only active providers are displayed.
  const grantStatus=z.enum(['connected','permission','disconnected']).optional()
  const statuses=z.object({ads:grantStatus,ga4:grantStatus,search_console:grantStatus}).parse(grants.data)
  const setup = { ...googleOAuthSetup(), mappingStorage: Boolean(service), workerSecret: Boolean(secret), vaultReady:worker?.data ?? null }
  const mappings:GoogleMapping[] = []
  const limit = 500
  while (clients.length) {
    const data=await readMappings(ctx,{after:mappings.at(-1)?.id,limit})
    mappings.push(...data)
    if (data.length<limit) break
  }
  return { enabled: settings.data?.enabled === true, setup, clients, mappings,
    sources: googleSources.map(source => ({ source, status: statuses[source] ?? 'disconnected' })) }
}

async function readGrant(db:Service,wid:string,source:GoogleSource) {
  const {data,error} = await db.rpc('google_read_grant',{wid,source_name:source})
  if (error) throw mappingError(error.code)
  return grantSchema.nullable().parse(data)
}

export async function grantConnection(db:Service,config:GoogleConfig,wid:string,source:GoogleSource,
  grant:z.infer<typeof grantSchema>,signal?:AbortSignal) {
  const refresh = decryptGoogleCredential(config,wid,source,grant.ciphertext)
  try {
    const token = await refreshGoogleAccess(config,source,refresh,signal)
    return {config,token,signal}
  } catch (error) {
    if (error instanceof GoogleError && ['authExpired','scope'].includes(error.code)) {
      await db.rpc('google_mark_grant_permission',{wid,source_name:source,expected_revision:grant.revision})
    }
    throw error
  }
}

export async function storeGoogleGrant(ctx:GoogleContext,config:GoogleConfig,source:GoogleSource,refresh:string,initiated:number) {
  requireManager(ctx)
  const wid = ctx.workspace.id
  const {error} = await workerDatabase().rpc('google_write_grant',{wid,actor:ctx.user,source_name:source,
    encrypted:encryptGoogleCredential(config,wid,source,refresh),initiated_at:new Date(initiated).toISOString()})
  if (error) throw new GoogleError('changed')
}

export async function setGoogleWorkspaceEnabled(ctx:GoogleContext,enabled:boolean) {
  requireManager(ctx)
  const {error} = await ctx.db.rpc('google_set_enabled',{wid:ctx.workspace.id,requested:enabled})
  if (error) throw new GoogleError('unavailable')
}

export async function disconnectGoogle(ctx:GoogleContext,source:GoogleSource) {
  requireManager(ctx)
  const {error} = await workerDatabase().rpc('google_write_grant',{wid:ctx.workspace.id,actor:ctx.user,source_name:source,
    encrypted:null,initiated_at:null})
  if (error) throw new GoogleError('unavailable')
}

export async function setGoogleMappingSync(ctx:GoogleContext,mapping:string,enabled:boolean) {
  requireManager(ctx)
  const {error} = await ctx.db.rpc('google_set_mapping_sync',{wid:ctx.workspace.id,mapping,requested:enabled})
  if (error) throw new GoogleError('unavailable')
}

/** Takes the resource away from its client, with every saved day. */
export async function removeGoogleMapping(ctx:GoogleContext,mapping:string) {
  requireManager(ctx)
  const {error} = await ctx.db.rpc('google_remove_mapping',{wid:ctx.workspace.id,mapping})
  if (error) throw new GoogleError('unavailable')
}

export async function claimClientGoogleSync(ctx: GoogleContext, input: {clientId: string; source: GoogleSource; mappingId: string}) {
  requireManager(ctx)
  const {clientId,source,mappingId} = input
  const wid = ctx.workspace.id
  const visible = await ctx.db.from('google_report_mappings').select('id').eq('workspace_id',wid)
    .eq('client_id',clientId).eq('source',source).eq('id',mappingId).maybeSingle()
  if (visible.error) throw mappingError(visible.error.code)
  if (!visible.data) throw new GoogleError('forbidden')

  const db = workerDatabase()
  const {data,error} = await db.rpc('google_claim_client_sync',{wid,actor:ctx.user,client:clientId,source_name:source,mapping:mappingId})
  if (error) throw mappingError(error.code)
  return {db,data}
}

export async function discoverGoogleResources(ctx:GoogleContext,source:GoogleSource,managerId?:string) {
  requireManager(ctx)
  const db = workerDatabase()
  const config = getGoogleConfig()
  const wid = ctx.workspace.id
  if (!config) throw new GoogleError('setup')
  const budget = await ctx.db.rpc('take_workspace_budget',{wid,operation_name:'mutation'})
  if (budget.error) throw mappingError(budget.error.code)
  if (!budget.data) throw new GoogleError('rate')
  const grant = await readGrant(db,wid,source)
  if (!grant) throw new GoogleError('disconnected')
  const connection = await grantConnection(db,config,wid,source,grant,AbortSignal.timeout(12000))
  return listGoogleResources(connection,source,normalizeGoogleManager(managerId))
}

export async function saveGoogleMapping(ctx:GoogleContext,input:GoogleMappingInput) {
  requireManager(ctx)
  const {clientId,source} = input
  const id = googleResourceId(source,input.resourceId)
  const managerId = source==='ads'?normalizeGoogleManager(input.managerId):null
  const wid = ctx.workspace.id
  const visible = await ctx.db.from('time_accounts').select('id').eq('workspace_id',wid).eq('id',clientId)
    .is('archived_at',null).maybeSingle()
  if (visible.error) throw mappingError(visible.error.code)
  if (!visible.data) throw new GoogleError('forbidden')
  const config = getGoogleConfig()
  const db = workerDatabase()
  const grant = await readGrant(db,wid,source)
  let resource = {id,name:id,managerId,timezone:null as string|null,currency:null as string|null}
  if (grant) {
    if (!config) throw new GoogleError('setup')
    const connection = await grantConnection(db,config,wid,source,grant,AbortSignal.timeout(12000))
    resource = await verifyGoogleResource(connection,source,id,managerId)
  }
  const {error} = await db.rpc('google_save_mapping',{wid,actor:ctx.user,client:clientId,source_name:source,
    resource:resource.id,resource_label:resource.name,manager:resource.managerId,source_timezone:resource.timezone,source_currency:resource.currency,
    history:input.historyDays ?? googleHistoryDays.default,refresh:input.refreshHours ?? googleRefreshHours.default,
    pilot_priorities:(input.priorities ?? '').slice(0,googlePrioritiesLimit),verified_revision:grant?.revision ?? null})
  if (error) throw mappingError(error.code)
  return {verified: Boolean(grant)}
}

const metric = z.number().finite().optional()
const storedMetrics = z.object({spend:metric,impressions:metric,clicks:metric,conversions:metric,users:metric,
  sessions:metric,engagedSessions:metric,keyEvents:metric,positionWeight:metric,interactions:metric,conversionValue:metric,
  dailyBudget:metric,activeUsers:metric,newUsers:metric,engagementSeconds:metric,keySessions:metric,revenue:metric})
const dimension = z.object({key:z.string(),id:z.string(),label:z.string()})
const rollup = z.object({
  days:z.array(z.object({date:z.iso.date(),metrics:storedMetrics,limited:z.boolean()})),
  rows:z.array(z.object({id:z.string(),grain:z.enum(['campaign','ad_group','detail']),dimensions:z.array(dimension),metrics:storedMetrics,previous:storedMetrics.nullish()})),
  detailLimited:z.boolean(),
})

export async function getDefaultGoogleClientId(ctx:GoogleContext,source:GoogleSource,mappingId?:string):Promise<string|null> {
  if (await getGoogleReportState(ctx)!=='enabled') return null
  const query=ctx.db.from('google_report_mappings').select('client_id')
    .eq('workspace_id',ctx.workspace.id).eq('source',source)
    .order('last_success_at',{ascending:false,nullsFirst:false}).order('id').limit(1)
  if (mappingId) query.eq('id',mappingId)
  const {data}=await query.abortSignal(AbortSignal.timeout(5000))
  return data?.[0]?.client_id ?? null
}

export const getGoogleMappings = cache(async (ctx:GoogleContext, clientId:string, source:GoogleSource) => {
  if (await getGoogleReportState(ctx)!=='enabled') return []
  return readMappings(ctx,{client:clientId,source})
})

function period(source:GoogleSource,range:GoogleDateRange,days:z.infer<typeof rollup>['days']):GoogleReportPeriod {
  const selected = days.filter(day=>day.date>=range.from && day.date<=range.to)
  const expectedDays = googleRangeLength(range)
  const lookup = new Map(selected.map(day=>[day.date,presentMetrics(source,day.metrics)]))
  const totals = selected.length ? presentMetrics(source,sumMetrics(selected.map(day=>day.metrics),source!=='ga4' || expectedDays===1)) : null
  return {
    range,complete:selected.length===expectedDays,
    coveredDays:selected.length,expectedDays,lastCoveredDate:selected.at(-1)?.date ?? null,totals,
    trend:Array.from({length:expectedDays},(_,index)=>{
      const date = addGoogleDays(range.from,index)
      return {date,metrics:lookup.get(date) ?? null}
    }),
  }
}

type ReportInput = GoogleDateRange & {clientId:string;source:GoogleSource;mappingId?:string}

export async function getGoogleReport(ctx:GoogleContext,input:ReportInput):Promise<GoogleReport|null> {
  const saved = await getSavedGoogleReport(ctx,input)
  return saved && (saved.live ? saved.live() : saved.report)
}

/** The saved rows. `live` asks Google for the exact totals that saved days cannot give. It can take 9 seconds, and answers with the saved report if Google does not. */
export async function getSavedGoogleReport(ctx:GoogleContext,input:ReportInput):Promise<{report:GoogleReport;live?:()=>Promise<GoogleReport>}|null> {
  if (await getGoogleReportState(ctx)!=='enabled') return null
  const client = (await getGoogleClients(ctx)).find(entry=>entry.id===input.clientId)
  if (!client) return null
  const {source,from,to} = input
  const wid = ctx.workspace.id
  const mappings = await getGoogleMappings(ctx,client.id,source)
  const mapping = input.mappingId ? mappings.find(item=>item.id===input.mappingId) : mappings[0]
  if (!mapping && input.mappingId) return null
  const base:GoogleReport = {source,client,mapping:mapping ?? null,status:mapping?.status ?? 'unmapped',current:null,previous:null,
    rows:[],detailLimited:false}
  if (!mapping) return {report:base}
  if (!mapping.lastSuccessAt && mapping.syncEnabled && (!getGoogleConfig() || !serviceDatabase())) base.status = 'unavailable'
  const currentRange = {from,to}
  const previousRange = comparisonRange(currentRange)
  const {data,error} = await ctx.db.rpc('google_report_rollup',{mapping:mapping.id,current_start:from,current_end:to,previous_start:previousRange.from})
  if (error) throw new GoogleError('unavailable')
  if (data===null) return null
  const stored = rollup.parse(data)
  const saved = {current:period(source,currentRange,stored.days),previous:period(source,previousRange,stored.days)}
  const savedRows = stored.rows.map(row=>({...row,metrics:presentMetrics(source,row.metrics),
    previous:row.previous ? presentMetrics(source,row.previous) : undefined}))
  const savedLimit = stored.detailLimited || stored.days.some(day=>day.limited)
  const finish = (current:GoogleReportPeriod,previous:GoogleReportPeriod,rows:GoogleReport['rows'],detailLimited:boolean,status=base.status):GoogleReport =>
    ({...base,current,previous,rows,detailLimited,status:status==='ready' && (!current.complete || !previous.complete) ? 'partial' : status})
  const report = finish(saved.current,saved.previous,savedRows,savedLimit)
  const config = getGoogleConfig()
  const db = serviceDatabase()
  if (source!=='ga4' || !(saved.current.complete || saved.previous.complete) || mapping.status!=='ready' || !config || !db) return {report}
  return {report,live:async()=>{
    const current = {...saved.current}, previous = {...saved.previous}
    let rows = savedRows, detailLimited = savedLimit
    try {
      const signal = AbortSignal.timeout(9000)
      const grant = await readGrant(db,wid,source)
      if (grant) {
        const live = await cachedAnalytics(config.key,[
          config.origin,wid,mapping.id,mapping.resourceId,mapping.lastSuccessAt,grant.revision,
          from,to,current.complete,previous.complete,
        ],async()=>{
          const connection = await grantConnection(db,config,wid,source,grant,signal)
          return Promise.all([
            current.complete ? googleGaPeriod(connection,mapping.resourceId,currentRange) : null,
            previous.complete ? googleGaPeriod(connection,mapping.resourceId,previousRange) : null,
            current.complete ? googleGaPeriodDetails(connection,mapping.resourceId,currentRange).catch(()=>null) : null,
          ] as const)
        })
        const [now,prior,details] = live ?? [null,null,null]
        for (const [result,target] of [[now,current],[prior,previous]] as const) {
          if (!result || !target.totals) continue
          target.totals = result.limited ? {...target.totals,users:null,newUsers:null,activeUsers:null} : presentMetrics('ga4', result.metrics)
          target.complete &&= !result.limited
        }
        if (details) {
          const previousRows = new Map(rows.map(row=>[JSON.stringify(row.dimensions),row.previous]))
          rows = details.rows.map((row,index)=>({id:String(index),grain:'detail',dimensions:row.dimensions,
            previous:previousRows.get(JSON.stringify(row.dimensions)),metrics:presentMetrics(source,row.metrics)}))
          detailLimited ||= details.limited
        }
      }
    } catch (problem) {
      if (problem instanceof GoogleError && problem.accessDenied) return finish(current,previous,rows,detailLimited,'permission')
      else if (problem instanceof GoogleError && problem.code==='rate') return finish(current,previous,rows,detailLimited,'delayed')
    }
    return finish(current,previous,rows,detailLimited)
  }}
}
