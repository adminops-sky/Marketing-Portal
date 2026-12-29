import { z } from 'zod'
import { canonicalAppOrigin } from '../../lib/config.ts'

export const tiktokCallback = '/api/auth/tiktok/callback'
const scopes = ['user.info.basic','user.info.stats','video.list']
export function tiktokConfig(env: Record<string,string|undefined>) {
  const origin = canonicalAppOrigin(env)
  const key = env.TIKTOK_CLIENT_KEY
  const secret = env.TIKTOK_CLIENT_SECRET
  if (!origin || !origin.startsWith('https:') || !key || !secret) return null
  return { origin, key, secret, callback:new URL(tiktokCallback,origin).href, cookie:'__Secure-jupiter-tiktok' }
}
type Config = NonNullable<ReturnType<typeof tiktokConfig>>
export function tiktokLoginUrl(config: Config,state:string) {
  const url = new URL('https://www.tiktok.com/v2/auth/authorize/')
  url.search = new URLSearchParams({client_key:config.key,response_type:'code',scope:scopes.join(','),
    redirect_uri:config.callback,state,disable_auto_auth:'1'}).toString()
  return url
}

export class TikTokFailure extends Error {
  /** `issuer`: TikTok does not accept the client key or secret of the portal. */
  readonly reason: 'access'|'expired'|'rate'|'unavailable'|'issuer'
  constructor(reason:TikTokFailure['reason']) {
    super('TikTok request failed')
    this.reason = reason
  }
}
const token = z.string().min(1).max(8192).regex(/^[!-~]+$/)
const identity = z.string().min(1).max(256)
const seconds = z.number().int().positive().max(5*366*86400)
const grant = z.object({access_token:token,refresh_token:token,scope:z.string(),open_id:identity})
export const tiktokCredential = grant.extend({expires_at:z.iso.datetime(),refresh_until:z.iso.datetime()})
type Credential = z.infer<typeof tiktokCredential>
const tiktokError = z.object({error:z.union([z.string(),z.object({code:z.string().optional()})]).optional()})
const count = z.number().int().nonnegative().nullish().catch(null)
const profile = z.object({open_id:identity,display_name:z.string().trim().min(1).max(240),
  follower_count:count,video_count:count,likes_count:count})
const video = z.object({id:identity,create_time:z.number().int().positive().max(4102444800),
  title:z.string().nullish(),like_count:count,comment_count:count,share_count:count,view_count:count})
const videos = z.object({videos:z.array(video).max(20),has_more:z.boolean(),cursor:z.number().int().optional()})
type Requester = (url:URL,init:RequestInit)=>Promise<Response>

// Fetch transparently expands compressed responses. Enforce the limit on the decoded bytes.
async function readBody(response:Response) {
  const reader=response.body?.getReader()
  if (!reader) return ''
  const chunks:Uint8Array[]=[]
  let size=0
  for (;;) {
    const {done,value}=await reader.read()
    if (done) return Buffer.concat(chunks).toString('utf8')
    size+=value.byteLength
    if (size>3_000_000) {
      await reader.cancel()
      throw new TikTokFailure('unavailable')
    }
    chunks.push(value)
  }
}

async function call(path:string,init:RequestInit,request:Requester) {
  try {
    const response = await request(new URL(path,'https://open.tiktokapis.com/v2/'),{
      ...init,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(6000),
    })
    if (response.status===429) {
      await response.body?.cancel().catch(()=>{})
      throw new TikTokFailure('rate')
    }
    const body = await readBody(response)
    if (path==='oauth/revoke/' && response.ok && body.trim()==='') return {}
    let data
    try { data=JSON.parse(body) }
    catch { data=null }
    const error = tiktokError.safeParse(data).data?.error
    const code = typeof error==='string' ? error : error?.code
    if (code==='rate_limit_exceeded') throw new TikTokFailure('rate')
    if (code==='invalid_client' || code==='unauthorized_client') throw new TikTokFailure('issuer')
    if (code==='access_token_invalid' && !path.startsWith('oauth/')) throw new TikTokFailure('expired')
    if ([401,403].includes(response.status) ||
        ['invalid_grant','scope_not_authorized','scope_permission_missed'].includes(code??''))
      throw new TikTokFailure('access')
    if (!response.ok || !data || typeof data!=='object' || (code && code!=='ok')) throw new TikTokFailure('unavailable')
    return data
  } catch (error) {
    if (error instanceof TikTokFailure) throw error
    throw new TikTokFailure('unavailable')
  }
}

function checkScope(scope:string) {
  const granted=scope.split(',')
  if (!granted.includes('user.info.basic') || !granted.includes('video.list')) throw new TikTokFailure('access')
}

export async function exchangeTikTok(config:Config,params:{code:string}|{refresh_token:string;open_id:string},
  request:Requester=fetch,now=Date.now()) {
  const body = new URLSearchParams({client_key:config.key,client_secret:config.secret})
  if ('code' in params) {
    body.set('grant_type','authorization_code')
    body.set('code',params.code)
    body.set('redirect_uri',config.callback)
  } else {
    body.set('grant_type','refresh_token')
    body.set('refresh_token',params.refresh_token)
  }
  const decoded = grant.extend({expires_in:seconds,refresh_expires_in:seconds}).safeParse(
    await call('oauth/token/',{method:'POST',body},request))
  if (!decoded.success) throw new TikTokFailure('unavailable')
  const {expires_in,refresh_expires_in,...credential} = decoded.data
  checkScope(credential.scope)
  if ('open_id' in params && credential.open_id!==params.open_id) throw new TikTokFailure('access')
  return {...credential,expires_at:new Date(now+expires_in*1000).toISOString(),
    refresh_until:new Date(now+refresh_expires_in*1000).toISOString()}
}

export async function revokeTikTok(config:Config,access:string,request:Requester=fetch) {
  const body = new URLSearchParams({client_key:config.key,client_secret:config.secret,token:access})
  await call('oauth/revoke/',{method:'POST',body},request)
}

export async function ownedTikTokProfile(credential:Pick<Credential,'scope'|'access_token'|'open_id'>,request:Requester=fetch) {
  checkScope(credential.scope)
  const stats=credential.scope.split(',').includes('user.info.stats')
  const fields='open_id,display_name'+(stats?',follower_count,video_count,likes_count':'')
  const result = await call('user/info/?fields='+fields,
    {headers:{Authorization:'Bearer '+credential.access_token}},request)
  const account = profile.safeParse(result.data?.user)
  if (!account.success || account.data.open_id!==credential.open_id) throw new TikTokFailure('access')
  return account.data
}

export async function tiktokReport(credential:Pick<Credential,'scope'|'access_token'|'open_id'>,request:Requester=fetch) {
  const user = await ownedTikTokProfile(credential,request)
  const metrics = {followers:user.follower_count??null,posts:user.video_count??null,likes:user.likes_count??null}
  const collected = new Map<string,z.infer<typeof video>>()
  let cursor:number|undefined
  let partial = Object.values(metrics).some(value=>value===null)
  for (let i=0;i<3;i++) {
    const result = await call('video/list/?fields=id,create_time,title,like_count,comment_count,share_count,view_count',{
      method:'POST',headers:{Authorization:'Bearer '+credential.access_token,'Content-Type':'application/json'},
      body:JSON.stringify({max_count:20,cursor}),
    },request)
    const page = videos.safeParse(result.data)
    if (!page.success) throw new TikTokFailure('unavailable')
    for (const row of page.data.videos) collected.set(row.id,row)
    if (!page.data.has_more) break
    if (!page.data.cursor || page.data.cursor===cursor || i===2) { partial=true; break }
    cursor=page.data.cursor
  }
  const posts = Array.from(collected.values(),row=>({
    id:row.id,title:row.title?.slice(0,180).toWellFormed()||'TikTok video',published:new Date(row.create_time*1000).toISOString(),
    likes:row.like_count??null,comments:row.comment_count??null,shares:row.share_count??null,views:row.view_count??null,
  }))
  return {metrics,posts,partial:partial || posts.some(post=>Object.values(post).includes(null))}
}

export async function syncTikTokReport(config:Config,grant:Credential,save:(grant:Credential)=>Promise<boolean>,
  request:Requester=fetch,now=Date.now()) {
  if (Date.parse(grant.refresh_until)<=now) throw new TikTokFailure('access')
  if (Date.parse(grant.expires_at)>now+3600_000) {
    try { return await tiktokReport(grant,request) }
    catch (error) {
      if (!(error instanceof TikTokFailure) || error.reason!=='expired') throw error
    }
  }
  // The lease must still be valid after rotating the refresh token.
  const replacement=await exchangeTikTok(config,grant,request,now)
  if (!await save(replacement)) return null
  return tiktokReport(replacement,request)
}
