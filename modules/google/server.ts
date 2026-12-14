import 'server-only'

import { createHash } from 'node:crypto'
import { cache } from 'react'
import { z } from 'zod'
import { serviceDatabase } from '@/lib/supabase'
import type { requireWorkspace } from '@/modules/workspace/session'
import {
  googleHistoryDays, googlePrioritiesLimit, googleRefreshHours, googleSources, type GoogleClient, type GoogleDateRange,
  type GoogleMapping, type GoogleMappingInput, type GoogleReport, type GoogleReportPeriod,
  type GoogleSettings, type GoogleSource, type GoogleTagComparison, type GoogleTagItem,
} from './contracts'
import { decryptGoogleCredential, encryptGoogleCredential, getGoogleConfig, GoogleError, googleOAuthSetup, googleSyncSecret, refreshGoogleAccess, type GoogleConfig } from './oauth'
import { googleGaPeriod, googleGaPeriodDetails, googleResourceId, listGoogleResources, normalizeGoogleManager, verifyGoogleResource } from './providers'
import { addGoogleDays, comparisonRange, googleRangeLength, presentMetrics, sumMetrics } from './report-math'

type GoogleContext = Awaited<ReturnType<typeof requireWorkspace>>
type Service = NonNullable<ReturnType<typeof serviceDatabase>>

const grantSchema = z.object({ciphertext:z.string(),revision:z.uuid()})
const mappingStatuses = z.enum(['pending','unverified','ready','permission','delayed','failed','disconnected'])
const columns = 'id,client_id,source,resource_id,resource_name,manager_id,timezone,currency,history_days,refresh_hours,priorities,sync_enabled,status,last_success_at'

const enabledWorkspace = cache(async (ctx:GoogleContext) => {
  return ctx.db.from('google_report_settings').select('enabled').eq('workspace_id',ctx.workspace.id)
    .abortSignal(AbortSignal.timeout(8000)).maybeSingle()
})

function googleSchemaMissing(code?:string) {
  return code==='PGRST202' || code==='PGRST205' || code==='42P01' || code==='42883'
}

export const getGoogleReportState = cache(async (ctx:GoogleContext) => {
  const {data,error} = await enabledWorkspace(ctx)
  if (error) return googleSchemaMissing(error.code)?'migration':'error'
  return ctx.features.includes('accounts') && data?.enabled===true?'enabled':'disabled'
})

export const getGoogleReportAccess = cache(async (ctx:GoogleContext) =>
  canManageGoogle(ctx) || (ctx.features.includes('accounts') && await getGoogleReportState(ctx)==='enabled'))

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

export const getGoogleClients = cache(async (ctx:GoogleContext):Promise<GoogleClient[]> => {
  if (!ctx.features.includes('accounts')) return []
  const clients:GoogleClient[] = []
  const limit = 500
  for (let from=0; ; from+=limit) {
    const {data,error} = await ctx.db.from('time_accounts').select('id,name').eq('workspace_id',ctx.workspace.id)
      .is('archived_at',null).order('name').order('id').range(from,from+limit-1).abortSignal(AbortSignal.timeout(8000))
    if (error) throw new GoogleError('unavailable')
    clients.push(...data)
    if (data.length<limit) return clients
  }
})

type MappingRecord = {
  id:string;client_id:string;source:string;resource_id:string;resource_name:string;manager_id:string|null;timezone:string|null;
  currency:string|null;history_days:number;refresh_hours:number;priorities:string;sync_enabled:boolean;status:string;last_success_at:string|null
}

function toMapping(row:MappingRecord):GoogleMapping {
  return {
    id:row.id,clientId:row.client_id,source:z.enum(googleSources).parse(row.source),
    resourceId:row.resource_id,resourceName:row.resource_name,managerId:row.manager_id,timezone:row.timezone,
    currency:row.currency,historyDays:row.history_days,refreshHours:row.refresh_hours,priorities:row.priorities,
    syncEnabled:row.sync_enabled,status:row.sync_enabled?mappingStatuses.parse(row.status):'paused',lastSuccessAt:row.last_success_at,
  }
}

export async function getGoogleSettings(ctx:GoogleContext):Promise<GoogleSettings> {
  requireManager(ctx)
  const wid = ctx.workspace.id
  const service = serviceDatabase()
  const config = getGoogleConfig()
  const secret = googleSyncSecret()
  const [settings,grants,clients,worker] = await Promise.all([
    enabledWorkspace(ctx),ctx.db.rpc('google_grant_statuses',{wid}).abortSignal(AbortSignal.timeout(8000)),getGoogleClients(ctx),
    service && config && secret ? service.rpc('google_worker_configured',{
      expected_origin:config.origin, secret_digest:createHash('sha256').update(secret).digest('hex'),
    }).abortSignal(AbortSignal.timeout(4000)) : null,
  ])
  if (settings.error || grants.error) throw new GoogleError('unavailable')
  const statuses = z.partialRecord(z.enum(googleSources),z.enum(['connected','permission','disconnected'])).parse(grants.data)
  const setup = { ...googleOAuthSetup(), mappingStorage: Boolean(service), workerSecret: Boolean(secret), vaultReady:worker?.data ?? null }
  const mappings:GoogleMapping[] = []
  const limit = 500
  for (let from=0; clients.length; from+=limit) {
    const {data,error} = await ctx.db.from('google_report_mappings').select(columns)
      .eq('workspace_id',wid).order('id').range(from,from+limit-1).abortSignal(AbortSignal.timeout(8000))
    if (error) throw new GoogleError('unavailable')
    mappings.push(...data.map(toMapping))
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
  sessions:metric,engagedSessions:metric,keyEvents:metric,positionWeight:metric})
const dimension = z.object({key:z.string(),id:z.string(),label:z.string()})
const tagItem = z.object({id:z.string(),name:z.string(),type:z.string(),kind:z.enum(['tag','trigger','variable']),fingerprint:z.string().optional()})
const tagVersion = z.object({id:z.string(),name:z.string(),items:z.array(tagItem)})
const rollup = z.object({
  days:z.array(z.object({date:z.iso.date(),metrics:storedMetrics,limited:z.boolean()})),
  rows:z.array(z.object({id:z.string(),grain:z.enum(['campaign','ad_group','detail']),dimensions:z.array(dimension),metrics:storedMetrics})),
  detailLimited:z.boolean(),
  tags:z.object({observed_at:z.string(),live_version:tagVersion.nullable(),previous_version:tagVersion.nullable(),
    latest_saved_version:tagVersion.nullable()}).nullable(),
})

type Version = z.infer<typeof tagVersion>
function diffTags(previous:Version|null,current:Version|null) {
  if (!previous || !current) return null
  const map = (items:Version['items']) => new Map(items.map(item=>[item.kind+':'+item.id,item]))
  const old = map(previous.items)
  const next = map(current.items)
  const result:{added:GoogleTagItem[];removed:GoogleTagItem[];changed:GoogleTagItem[]} = {added:[],removed:[],changed:[]}
  const safe = ({id,name,type,kind}:GoogleTagItem) => ({id,name,type,kind})
  for (const [key,item] of next) {
    const prior = old.get(key)
    if (!prior) result.added.push(safe(item))
    else if (item.name!==prior.name || item.type!==prior.type || item.fingerprint!==prior.fingerprint) result.changed.push(safe(item))
  }
  for (const [key,item] of old) if (!next.has(key)) result.removed.push(safe(item))
  return result
}

function compareTags(tags:z.infer<typeof rollup>['tags']):GoogleTagComparison|null {
  if (!tags) return null
  const {live_version:current,previous_version:previous,latest_saved_version:latestSaved} = tags
  const safe = (version:Version|null) => version && ({id:version.id,name:version.name,
    items:version.items.map(({id,name,type,kind})=>({id,name,type,kind}))})
  return {observedAt:tags.observed_at,current:safe(current),previous:safe(previous),latestSaved:safe(latestSaved),
    publishedChanges:diffTags(previous,current),latestSavedChanges:diffTags(current,latestSaved)}
}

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

export async function getGoogleReport(ctx:GoogleContext,input:GoogleDateRange & {clientId:string;source:GoogleSource}):Promise<GoogleReport|null> {
  if (await getGoogleReportState(ctx)!=='enabled') return null
  const client = (await getGoogleClients(ctx)).find(entry=>entry.id===input.clientId)
  if (!client) return null
  const {source,from,to} = input
  const wid = ctx.workspace.id
  const found = await ctx.db.from('google_report_mappings').select(columns).eq('workspace_id',wid)
    .eq('client_id',client.id).eq('source',source).maybeSingle()
  if (found.error) throw new GoogleError('unavailable')
  const mapping = found.data ? toMapping(found.data) : null
  const base:GoogleReport = {source,client,mapping,status:mapping?.status ?? 'unmapped',current:null,previous:null,
    rows:[],detailLimited:false,tagComparison:null}
  if (!mapping) return base
  if (!mapping.lastSuccessAt && mapping.syncEnabled && (!getGoogleConfig() || !serviceDatabase())) base.status = 'unavailable'
  const currentRange = {from,to}
  const previousRange = comparisonRange(currentRange)
  const {data,error} = await ctx.db.rpc('google_report_rollup',{mapping:mapping.id,current_start:from,current_end:to,previous_start:previousRange.from})
  if (error) throw new GoogleError('unavailable')
  if (data===null) return null
  const stored = rollup.parse(data)
  if (source==='tag_manager') return {...base,tagComparison:compareTags(stored.tags)}
  const current = period(source,currentRange,stored.days)
  const previous = period(source,previousRange,stored.days)
  let rows = stored.rows.map(row=>({...row,metrics:presentMetrics(source,row.metrics)}))
  let detailLimited = stored.detailLimited || stored.days.some(day=>day.limited && day.date>=from)
  if (source==='ga4' && (current.complete || previous.complete) && mapping.status==='ready') {
    const config = getGoogleConfig()
    const db = serviceDatabase()
    if (config && db) {
      try {
        const signal = AbortSignal.timeout(9000)
        const grant = await readGrant(db,wid,source)
        if (grant) {
          const connection = await grantConnection(db,config,wid,source,grant,signal)
          const [now,prior,details] = await Promise.all([
            current.complete ? googleGaPeriod(connection,mapping.resourceId,currentRange) : null,
            previous.complete ? googleGaPeriod(connection,mapping.resourceId,previousRange) : null,
            current.complete ? googleGaPeriodDetails(connection,mapping.resourceId,currentRange).catch(()=>null) : null,
          ])
          for (const [result,target] of [[now,current],[prior,previous]] as const) {
            if (!result || !target.totals) continue
            target.totals = result.limited ? {...target.totals,users:null} : presentMetrics('ga4', result.metrics)
            target.complete &&= !result.limited
          }
          if (details) {
            rows = details.rows.map((row,index)=>({id:String(index),grain:'detail',dimensions:row.dimensions,
              metrics:presentMetrics(source,row.metrics)}))
            detailLimited = details.limited
          }
        }
      } catch (problem) {
        if (problem instanceof GoogleError && problem.accessDenied) base.status='permission'
        else if (problem instanceof GoogleError && problem.code==='rate') base.status='delayed'
      }
    }
  }
  return {...base,current,previous,rows,detailLimited,
    status:base.status==='ready' && (!current.complete || !previous.complete) ? 'partial' : base.status}
}
