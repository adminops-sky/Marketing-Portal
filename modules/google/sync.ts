import 'server-only'

import { z } from 'zod'
import type { Json } from '@/lib/database.types'
import { serviceDatabase } from '@/lib/supabase'
import { googleSources, type GoogleSource } from './contracts'
import { getGoogleConfig, GoogleError, type GoogleConfig } from './oauth'
import { fetchGoogleDay, fetchGoogleTagSnapshot, verifyGoogleResource } from './providers'
import { claimClientGoogleSync, grantConnection } from './server'

const claims = z.array(z.object({
  id:z.uuid(),workspace_id:z.uuid(),source:z.enum(googleSources),resource_id:z.string(),manager_id:z.string().nullable(),
  resource_name:z.string(),timezone:z.string().nullable(),currency:z.string().nullable(),checked_revision:z.uuid().nullable(),
  failure_count:z.number().int().nonnegative(),revision:z.uuid(),ciphertext:z.string(),lease:z.uuid(),
})).max(3)
const preparation = z.object({valid:z.boolean(),date:z.iso.date().nullish()})
type Claim = z.infer<typeof claims>[number]
type Service = NonNullable<ReturnType<typeof serviceDatabase>>

async function finish(db:Service,claim:Claim,outcome:string,bundle:Json,retry=0) {
  const {data,error} = await db.rpc('google_finish_sync',{mapping:claim.id,token:claim.lease,outcome,bundle,retry_seconds:retry})
  if (error) throw new GoogleError('unavailable')
  return data ? outcome : 'interrupted'
}

async function syncOne(db:Service,config:GoogleConfig,claim:Claim,interactive = false) {
  const signal = AbortSignal.timeout(42000)
  const source = claim.source
  try {
    const connection = await grantConnection(db,config,claim.workspace_id,source,claim,signal)
    const resource = claim.checked_revision===claim.revision
      ? {id:claim.resource_id,name:claim.resource_name,managerId:claim.manager_id,timezone:claim.timezone,currency:claim.currency}
      : await verifyGoogleResource(connection,source,claim.resource_id,claim.manager_id)
    const {data,error} = await db.rpc('google_prepare_sync',{mapping:claim.id,token:claim.lease,
      resource_label:resource.name,source_timezone:resource.timezone,source_currency:resource.currency})
    if (error) throw new GoogleError('unavailable')
    const work = preparation.parse(data)
    if (!work.valid) return 'interrupted'
    if (source==='tag_manager') {
      return await finish(db,claim,'ready',await fetchGoogleTagSnapshot(connection,resource.id))
    }
    if (!work.date) return await finish(db,claim,'idle',null)
    const {rows,detailLimited} = await fetchGoogleDay(connection,source,resource,work.date)
    const totals = rows.find(row=>row.grain==='total')?.metrics
    if (!totals) throw new GoogleError('failed')
    return await finish(db,claim,'ready',{totals,rows:rows.filter(row=>row.grain!=='total'),detailLimited})
  } catch (problem) {
    const error = problem instanceof GoogleError ? problem : new GoogleError('failed')
    const outcome = error.accessDenied?'permission':error.code==='rate'?'delayed':'failed'
    const jitter = Math.floor(Math.random()*30)
    const delay = Math.max(error.retryAfter ?? 0, 60 * 2 ** Math.min(claim.failure_count,outcome==='permission'?10:8)+jitter)
    const finished = await finish(db,claim,outcome,null,delay)
    if (interactive && finished===outcome) throw error
    return finished
  }
}

export async function runGoogleSync(config:GoogleConfig) {
  const db = serviceDatabase()
  if (!db) throw new GoogleError('unavailable')
  const {data,error} = await db.rpc('google_claim_sync',{batch_size:3})
  if (error) throw new GoogleError('unavailable')
  const jobs = claims.parse(data)
  const results = await Promise.allSettled(jobs.map(claim=>syncOne(db,config,claim)))
  return {
    attempted:jobs.length,
    synced:results.filter(item=>item.status==='fulfilled' && item.value==='ready').length,
    failed:results.filter(item=>item.status==='rejected' || ['delayed','failed','permission'].includes(item.value)).length,
  }
}

export async function syncGoogleClient(ctx:Parameters<typeof claimClientGoogleSync>[0], client:string, source:GoogleSource, mapping:string) {
  const config = getGoogleConfig()
  if (!config) throw new GoogleError('setup')
  const {db,data} = await claimClientGoogleSync(ctx,{clientId:client,source,mappingId:mapping})
  const [claim] = claims.parse(data)
  return claim ? syncOne(db,config,claim,true) : 'idle'
}
