import 'server-only'
import type { ApplicationDatabase } from '@/lib/database'
import { serviceDatabase as metaDatabase } from '@/lib/supabase'
import { z } from 'zod'
import { syncTikTokReport, tiktokCredential, TikTokFailure } from './tiktok'
import type { SocialClaim } from './social-contracts'
import { readOwnedMeta } from './meta-insights'
import { fetchMetaPortfolio, listManagedPages, listMetaAccounts, MetaGraphError } from './graph'
import type { MetaConfig } from './oauth'
import { socialApps } from './app-config'

export { metaDatabase }

export async function refreshMetaPortfolio(db: NonNullable<ReturnType<typeof metaDatabase>>, workspace: string, loadApps=socialApps) {
  const claimed = await db.rpc('claim_meta_refresh', { wid: workspace })
  if (claimed.error) {
    console.error('Meta refresh claim failed', { code: claimed.error.code })
    return false
  }
  const claim = claimed.data?.[0]
  if (!claim) return false
  const args = {wid:workspace,lease:claim.claim}
  const current = await db.rpc('meta_refresh_credentials', args)
  const stored = current.error?.code==='PGRST202' ? await db.rpc('get_meta_page_tokens',args) : current
  const credentials = stored.data?.[0]
  const write = {
    wid: workspace, lease: claim.claim, outcome: 'unavailable',
    fb: null, ig: null, media: null, fb_comments: null, ig_comments: null,
  } satisfies ApplicationDatabase['public']['Functions']['finish_meta_portfolio_refresh']['Args']
  if (!credentials || stored.error) {
    await db.rpc('finish_meta_portfolio_refresh', write)
    return false
  }
  let snapshot
  try {
    const direct = 'page_only' in credentials && credentials.page_only===true
    const apps=await loadApps()
    const config = (!direct && apps.meta) || apps.page
    snapshot = await fetchMetaPortfolio(config, {
      pageId: claim.page_id, pageToken: credentials.page_token, userToken: credentials.user_token,
      instagramId: credentials.instagram_id, instagramName: credentials.instagram_name,
    })
  } catch {
    await db.rpc('finish_meta_portfolio_refresh', write)
    return false
  }
  const { error } = await db.rpc('finish_meta_portfolio_refresh', {
    ...write, outcome: snapshot.status, fb: snapshot.fbFollowers, ig: snapshot.igFollowers, media: snapshot.igMedia,
    fb_comments: snapshot.facebook, ig_comments: snapshot.instagram,
  })
  if (error) console.error('Meta refresh persistence failed', { code: error.code })
  return !error && (snapshot.fbFollowers !== null || snapshot.igFollowers !== null || snapshot.igMedia !== null)
}

// Accounts keep the token they were connected with, so a new Meta login has to reach each of them.
export async function renewCompanyAccounts(db:Worker, config:MetaConfig, workspace:string, user:string) {
  const args={wid:workspace,actor_id:user}
  const [accounts,authorization]=await Promise.all([db.rpc('social_meta_accounts',args),db.rpc('get_meta_graph_token',args)])
  const login=authorization.data?.[0]
  if (!login || !accounts.data?.length) return
  const [pages,ads]=await Promise.all([listManagedPages(config,login.user_token),
    accounts.data.some(a=>a.provider==='meta_ads') ? listMetaAccounts(config,login.user_token).then(result=>result.ads.rows) : []])
  await Promise.all(accounts.data.map(({provider,external_id})=>{
    const page=pages.find(p=>(provider==='instagram'?p.instagram?.id:p.id)===external_id)
    const ad=provider==='meta_ads' && ads.find(a=>a.id===external_id)
    const label=provider==='meta_ads' ? ad && (ad.name||'Ad account '+ad.id) : provider==='instagram' ? page?.instagram?.username||page?.name : page?.name
    return label && db.rpc('social_connect',{...args,network:provider,revision_id:login.revision,external_key:external_id,label,
      page_token:provider==='facebook' ? page?.token ?? null : null})
  }))
}

type Worker = NonNullable<ReturnType<typeof metaDatabase>>

async function runSocialJob(db:Worker,job:SocialClaim,apps:Awaited<ReturnType<typeof socialApps>>) {
  const {account,lease,provider,external_id:id}=job
  const args={account,lease}
  let result
  try {
    if (provider==='tiktok') {
      const config=apps.tiktok
      const grant=tiktokCredential.safeParse(job.credential).data
      if (!config) throw new Error('Provider configuration unavailable')
      if (!grant || grant.open_id!==id) throw new TikTokFailure('access')
      result=await syncTikTokReport(config,grant,async credential=>{
        const rotated=await db.rpc('rotate_social_token',{...args,credential})
        return rotated.data===true
      })
      if (!result) return false
    } else {
      const config=apps.meta
      const grant=z.object({access_token:z.string(),expires_at:z.string().nullable()}).safeParse(job.credential).data
      if (!config) throw new Error('Provider configuration unavailable')
      if (!grant || (grant.expires_at && Date.parse(grant.expires_at)<=Date.now())) throw new MetaGraphError('expired')
      result=await readOwnedMeta(config,provider,id,grant.access_token)
    }
  } catch (error) {
    const reason=error instanceof MetaGraphError || error instanceof TikTokFailure ? error.reason : 'unavailable'
    await db.rpc('finish_social_job',{...args,counts:{},posts:[],
      outcome:reason==='rate'||reason==='unavailable'?reason:'access'})
    return false
  }
  const saved=await db.rpc('finish_social_job',{...args,counts:result.metrics,posts:result.posts,
    outcome:result.partial?'partial':'current'})
  return saved.data===true
}

export async function runSocialJobs(db:Worker,loadApps=socialApps) {
  const jobs=await db.rpc('claim_social_jobs',{})
  if (jobs.error) throw new Error('Social job claim failed')
  if (!jobs.data?.length) return {attempted:0,captured:0}
  const apps=await loadApps()
  const results=await Promise.allSettled(jobs.data.map(job=>runSocialJob(db,job,apps)))
  return {attempted:results.length,captured:results.filter(result=>result.status==='fulfilled'&&result.value).length}
}
