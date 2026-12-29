import { z } from 'zod'
import { graphGet, metaAdAccountId, MetaGraphError, metaPageId, requestGraph } from './graph.ts'
import type { MetaConfig } from './oauth.ts'
import type { Provider } from './social-contracts.ts'
import type { Json } from '../../lib/database.types.ts'

type Metrics = Record<string,Json>
const numeric = z.union([z.number(),z.string().regex(/^\d+(?:\.\d+)?$/).transform(Number)])
  .refine(n=>n>=0 && n<=Number.MAX_SAFE_INTEGER).nullish().catch(null)
const profile = z.object({id:metaPageId,followers_count:numeric,media_count:numeric})
const summary = z.object({summary:z.object({total_count:numeric})}).nullish()
const insight = z.object({
  name:z.string(),values:z.array(z.object({value:numeric,end_time:z.string().optional()})).optional(),
  total_value:z.object({value:numeric,breakdowns:z.array(z.object({
    results:z.array(z.object({dimension_values:z.array(z.string().max(80)),value:numeric})),
  })).optional()}).optional(),
})
const insights = z.object({data:z.array(insight)})
const post = z.object({
  id:z.string().min(1).max(120),message:z.string().nullish(),caption:z.string().nullish(),
  created_time:z.string().optional(),timestamp:z.string().optional(),media_product_type:z.string().optional(),
  reactions:summary,comments:summary,shares:z.object({count:numeric}).nullish(),
  like_count:numeric,comments_count:numeric,insights:insights.nullish(),
})
const actions = z.array(z.object({action_type:z.string().max(100),value:numeric})).nullish()
const paid = z.object({
  campaign_name:z.string().optional(),ad_id:z.string().optional(),ad_name:z.string().optional(),
  account_currency:z.string().regex(/^[A-Z]{3}$/).optional(),date_start:z.iso.date(),date_stop:z.iso.date(),
  spend:numeric,impressions:numeric,clicks:numeric,ctr:numeric,cpc:numeric,cpm:numeric,
  conversions:actions,actions,
})
const edge = z.object({data:z.array(z.unknown()),paging:z.object({
  next:z.string().optional(),cursors:z.object({after:z.string().max(2048).optional()}).optional(),
}).optional()})
const paidFields = 'account_currency,date_start,date_stop,spend,impressions,clicks,ctr,cpc,cpm,conversions,actions'
function adMetrics(row:z.infer<typeof paid>) {
  // Meta counts the leads of lead ads under actions, not under conversions.
  const leads=row.actions?.filter(action=>action.action_type==='lead') ?? []
  const counted=[...leads,...(row.conversions ?? []).filter(action=>!leads.length || action.action_type!=='lead')]
  return {currency:row.account_currency??null,start:row.date_start,end:row.date_stop,
    spend:row.spend??null,impressions:row.impressions??null,clicks:row.clicks??null,ctr:row.ctr??null,
    cpc:row.cpc??null,cpm:row.cpm??null,conversions:row.conversions || leads.length ? counted.slice(0,20).map(c=>({type:c.action_type,count:c.value??null})) : null}
}

export async function readOwnedMeta(config:MetaConfig,provider:Exclude<Provider,'tiktok'>,id:string,
  token:string,request=requestGraph,now=Date.now()) {
  const deadline = AbortSignal.timeout(19000)
  const get = <T>(path:string,args:Record<string,string>,schema:z.ZodType<T>) =>
    graphGet(config,path,args,schema,request,token,deadline)
  const posts:Metrics[]=[]
  const seenIds=new Set<string>()
  let partial=false
  async function pages(path:string,query:Record<string,string>) {
    let after:string|undefined
    const seen=new Set<string>()
    const rows:unknown[]=[]
    for (let i=0;i<3;i++) {
      const page = await get(path,{...query,limit:'20',...(after?{after}:{})},edge)
      rows.push(...page.data.slice(0,20))
      if (!page.paging?.next) break
      after=page.paging.cursors?.after
      if (!after || seen.has(after) || i===2) { partial=true; break }
      seen.add(after)
    }
    return rows
  }
  // Missing optional fields need not erase valid account totals. Never swallow throttling or invalid tokens.
  function unavailable(error:unknown) {
    if (!(error instanceof MetaGraphError) || !['access','unavailable'].includes(error.reason)) throw error
    partial=true
    return null
  }
  if (provider==='meta_ads') {
    const path='act_'+metaAdAccountId.parse(id)+'/insights'
    const args={date_preset:'last_30d',fields:paidFields}
    const totals=await get(path,{...args,level:'account',limit:'1'},z.object({data:z.array(paid)}))
    const row=totals.data[0]
    if (!row) return {metrics:{},posts,partial:true}
    const detail=await pages(path,{...args,fields:paidFields+',campaign_name,ad_name,ad_id',level:'ad',sort:'["clicks_descending"]'}).catch(unavailable)
    for (const item of detail??[]) {
      const ad=paid.safeParse(item).data
      if (!ad?.ad_id) { partial=true; continue }
      if (seenIds.has(ad.ad_id)) continue
      seenIds.add(ad.ad_id)
      posts.push({...adMetrics(ad),id:ad.ad_id,title:[ad.campaign_name,ad.ad_name].filter(Boolean).join(' / ').slice(0,240).toWellFormed()||'Ad'})
    }
    return {metrics:adMetrics(row),posts,partial:partial || row.spend==null || row.impressions==null || row.clicks==null}
  }

  const account=metaPageId.parse(id)
  const ig=provider==='instagram'
  const base=await get(account,{fields:ig?'id,followers_count,media_count':'id,followers_count'},profile)
  if (base.id!==account) throw new MetaGraphError('mismatch')
  const metrics:Metrics={followers:base.followers_count??null}
  if (ig) metrics.posts=base.media_count??null
  const path=account+(ig?'/media':'/published_posts')
  const fields=ig?'id,caption,timestamp,media_product_type,like_count,comments_count':
    'id,message,created_time,reactions.limit(0).summary(true),comments.limit(0).summary(true),shares'
  const extras=ig?',insights.metric(views,saved,shares){name,values}':''
  const until=Math.floor(now/86400000)*86400
  const query={period:'day',since:String(until-86400),until:String(until)}
  const since=until-86400*(ig?30:90)
  const series={period:'day',since:String(since),until:String(until)}
  const dailyMetrics=(metric:string)=>get(account+'/insights',ig?
    {...query,metric_type:'total_value',metric}:{...series,metric},insights)
  const [content,daily,audience,video,reach]=await Promise.all([
    pages(path,{fields:fields+extras}).catch(error=>{
      unavailable(error)
      return ig ? pages(path,{fields}).catch(unavailable) : null
    }),
    dailyMetrics(ig?'reach,views,total_interactions,profile_views,saves,shares':'page_media_view,page_total_media_view_unique').catch(error=>{
      if (!(error instanceof MetaGraphError) || error.reason!=='unavailable' || error.code!==100) throw error
      partial=true
      return dailyMetrics(ig?'reach,views,total_interactions':'page_media_view')
    }).catch(unavailable),
    ig?get(account+'/insights',{metric:'follower_demographics',metric_type:'total_value',period:'lifetime',timeframe:'last_30_days',
      breakdown:'country'},insights).catch(unavailable):null,
    ig?null:get(account+'/insights',{...query,metric:'page_video_views'},insights).catch(unavailable),
    ig?get(account+'/insights',{...series,metric_type:'time_series',metric:'reach'},insights).catch(unavailable):null,
  ])
  // Provider days end at a supplied instant. Keep these apart from Cairo account snapshots.
  const values=(ig?reach:daily)?.data.find(row=>row.name===(ig?'reach':'page_media_view'))?.values
  const history:Record<string,number>={}
  for (const point of values??[]) {
    const end=Date.parse(point.end_time??'')
    if (point.value!=null && end>since*1000 && end<=until*1000) {
      history[new Date(end).toISOString().slice(0,10)]=point.value
    }
  }
  if (Object.keys(history).length) metrics.daily=history
  const labels:Record<string,string>=ig?{reach:'reach',views:'views',total_interactions:'interactions',
    profile_views:'profileViews',saves:'saves',shares:'shares'}:{page_media_view:'views',page_total_media_view_unique:'uniqueViewers'}
  for (const [field,key] of Object.entries(labels)) {
    const source=daily?.data.find(item=>item.name===field)
    const point=source?.values?.findLast(row=>{
      if (!row.end_time) return source.values?.length===1
      const end=Date.parse(row.end_time)
      return end>(until-86400)*1000 && end<=until*1000
    })
    metrics[key]=ig ? source?.total_value?.value??null : point?.value??null
    if (point?.end_time) metrics.periodEnd=point.end_time
    if (metrics[key]===null) partial=true
  }
  if (ig) {
    metrics.periodEnd=new Date(until*1000).toISOString()
    metrics.countries=audience?.data[0]?.total_value?.breakdowns?.[0]?.results.slice(0,10).map(row=>({
      country:row.dimension_values[0]??'Unknown',followers:row.value??null,
    }))??null
  } else {
    metrics.videoViews=video?.data.find(item=>item.name==='page_video_views')?.values?.at(-1)?.value??null
    if (metrics.videoViews===null) partial=true
  }
  for (const item of content??[]) {
    const row=post.safeParse(item).data
    const timestamp=Date.parse(row?.timestamp??row?.created_time??'')
    if (!row || !Number.isFinite(timestamp)) { partial=true; continue }
    if (seenIds.has(row.id)) continue
    seenIds.add(row.id)
    const metric=(name:string)=>row.insights?.data.find(value=>value.name===name)?.values?.[0]?.value??null
    posts.push({id:row.id,title:(row.caption||row.message||row.media_product_type||'Facebook post').slice(0,180).toWellFormed(),
      published:new Date(timestamp).toISOString(),likes:(ig?row.like_count:row.reactions?.summary.total_count)??null,
      comments:(ig?row.comments_count:row.comments?.summary.total_count)??null,
      shares:ig?metric('shares'):row.shares?.count??null,views:metric('views'),saves:metric('saved')})
  }
  return {metrics,posts,partial:partial || metrics.followers===null}
}
