import 'server-only'

import { cache } from 'react'
import { googleSourceLabels, googleSources, type GoogleGrantStatus, type GoogleMapping } from '@/modules/google/contracts'
import { googleOAuthSetup } from '@/modules/google/oauth'
import { canManageGoogle, googleStateRead } from '@/modules/google/server'
import { serviceDatabase } from '@/lib/supabase'
import type { requireWorkspace } from '@/modules/workspace/session'
import { aiStanding, googleStanding, googleStuck, socialStanding, type Standing } from './standing'

type Context=Awaited<ReturnType<typeof requireWorkspace>>

/** The integrations that wait for this administrator, by the names of their rows. `checked` is false when a part did not load. */
export const integrationNeeds=cache(async (ctx:Context):Promise<{needs:{href:string;name:string}[];checked:boolean}>=>{
  if (!canManageGoogle(ctx)) return {needs:[],checked:true}
  const {db,workspace:{id:wid}}=ctx
  const signal=()=>AbortSignal.timeout(5000)
  const social=ctx.features.includes('portfolio') && ctx.sectionLevels.portfolio==='full'
  const [state,grants,mappings,keys,ai,page,accounts]=await Promise.all([
    googleStateRead(db,wid),
    db.rpc('google_grant_statuses',{wid}).abortSignal(signal()),
    db.from('google_report_mappings').select('source,status,sync_enabled,client_id').eq('workspace_id',wid).limit(500).abortSignal(signal()),
    db.rpc('integration_settings',{wid}).abortSignal(signal()),
    db.rpc('signal_ai_provider',{wid}).abortSignal(signal()),
    social ? db.from('meta_portfolios').select('origin,status').eq('workspace_id',wid).abortSignal(signal()).maybeSingle() : null,
    social ? db.rpc('social_accounts',{wid}).abortSignal(signal()) : null,
  ])
  const saved=new Set(keys.data?.map(row=>row.provider))
  const statuses=(grants.data ?? {}) as Partial<Record<string,GoogleGrantStatus>>
  const accountsOf=(network:string)=>accounts?.data?.filter(row=>!row.demo && row.provider===network) ?? null
  const resources=mappings.data?.map(row=>({...row,status:row.sync_enabled ? row.status as GoogleMapping['status'] : 'paused' as const})) ?? []
  const found:[{setup:string;googleClient?:string},string,Standing][]=[
    ...(grants.error || mappings.error ? [] : googleSources.map((source):typeof found[number]=>{
      const saved=resources.filter(row=>row.source===source)
      const client=saved.find(googleStuck)?.client_id
      return [{setup:source,...(client && {googleClient:client})},googleSourceLabels[source],googleStanding({
        ready:!!serviceDatabase() && !googleOAuthSetup().missing.length,enabled:state.data?.enabled===true,status:statuses[source] ?? 'disconnected',mappings:saved})]
    })),
    [{setup:'meta'},'Facebook',socialStanding(accountsOf('facebook'),page?.data?.origin==='graph' ? page.data.status : undefined)],
    [{setup:'meta'},'Instagram',socialStanding(accountsOf('instagram'))],
    [{setup:'meta'},'Meta ads',socialStanding(accountsOf('meta_ads'))],
    [{setup:'tiktok'},'TikTok',socialStanding(accountsOf('tiktok'))],
    [{setup:'ai'},'AI setup',aiStanding({active:keys.error ? null : ai.data,keys:saved,collecting:saved.has('creatorcrawl') || saved.has('scrapecreators')})],
  ]
  return {needs:found.filter(([,,standing])=>standing.tone==='need').map(([query,name])=>({href:'?'+new URLSearchParams(query),name})),
    checked:[state,grants,mappings,keys,ai,page,accounts].every(result=>!result?.error)}
})
