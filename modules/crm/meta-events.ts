import 'server-only'
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'
import { metaGraphVersion } from '../meta/oauth.ts'
import type { ConversionJob } from './meta-types.ts'

type Purpose='page'|'dataset'
export function configured(raw=process.env.CRM_META_CREDENTIAL_KEY) {
  return !!raw && Buffer.from(raw,'base64').length===32 && Buffer.from(raw,'base64').toString('base64')===raw
}

function key(raw:string|undefined) {
  if (!raw || !configured(raw)) throw Error('Meta credential storage unavailable')
  return Buffer.from(raw,'base64')
}

export function seal(wid:string,account:string,purpose:Purpose,value:string,raw=process.env.CRM_META_CREDENTIAL_KEY) {
  const iv=randomBytes(12)
  const cipher=createCipheriv('aes-256-gcm',key(raw),iv)
  cipher.setAAD(Buffer.from([wid,account,purpose].join('/')))
  const encrypted=Buffer.concat([cipher.update(value,'utf8'),cipher.final()])
  return Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64')
}

export function unseal(wid:string,account:string,purpose:Purpose,value:string,raw=process.env.CRM_META_CREDENTIAL_KEY) {
  const blob=Buffer.from(value,'base64')
  if (blob.length<=28) throw Error('Invalid credential')
  const cipher=createDecipheriv('aes-256-gcm',key(raw),blob.subarray(0,12))
  cipher.setAAD(Buffer.from([wid,account,purpose].join('/')))
  cipher.setAuthTag(blob.subarray(12,28))
  return Buffer.concat([cipher.update(blob.subarray(28)),cipher.final()]).toString('utf8')
}

export function callbackToken(secret:string) {
  return createHmac('sha256',secret).update('portal/crm/meta/webhook-verification/v1').digest('hex')
}

function graph() { return 'https://graph.facebook.com/'+metaGraphVersion(process.env.META_GRAPH_VERSION)+'/' }

export async function verifyPage(account:string,token:string,request=fetch) {
  return !!await inspectMeta(account,token,'page','',request)
}

export async function inspectMeta(account:string,token:string,kind:'page'|'whatsapp',instagram:string,request=fetch,secret=process.env.CRM_META_APP_SECRET) {
  const url=new URL(graph()+(kind==='page'?'me':account))
  url.searchParams.set('fields',kind==='whatsapp'?'id,display_phone_number':instagram?'id,name,instagram_business_account':'id,name')
  if (secret)
    url.searchParams.set('appsecret_proof',createHmac('sha256',secret).update(token).digest('hex'))
  const response=await request(url,{headers:{Authorization:'Bearer '+token},redirect:'error',cache:'no-store',
    signal:AbortSignal.timeout(6000)})
  if (!response.ok) return null
  const result=await response.json()
  if (result.id!==account || (instagram && result.instagram_business_account?.id!==instagram)) return null
  if (kind==='whatsapp' && !result.display_phone_number) return null
  return {label:String(kind==='page'?result.name||account:result.display_phone_number).slice(0,120)}
}

/** Whether a Page can only be saved with its token. A Page connected without forms may have a token that cannot read leads, and Facebook
    may not send them, so its first form needs the token as much as a new Page or another Instagram account. */
export function needsToken(current:{forms:string[];igForms?:string[];instagram?:string|null}|undefined,leads:boolean,instagram:string) {
  return !current || (leads && !current.forms.length && !current.igForms?.length) || (!!instagram && current.instagram!==instagram)
}

/** Why a Page token will not last or not do, in words for the admin, or nothing. Meta answers only about tokens of the same app,
    so without the app ID, or when Meta gives no answer, the token is taken as it is. */
export async function tokenProblem(token:string,app:{appId?:string;secret?:string},forms:boolean,request=fetch) {
  if (!app.appId || !app.secret) return null
  try {
    const url=new URL(graph()+'debug_token')
    url.searchParams.set('input_token',token)
    const response=await request(url,{headers:{Authorization:'Bearer '+app.appId+'|'+app.secret},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(6000)})
    const found=(await response.json()).data
    if (!response.ok || !found) return null
    if (found.is_valid===false) return 'This token no longer works, or it is not from this Meta app. Create a new one.'
    if (Number(found.expires_at)>0) return 'This token stops working on '+new Date(found.expires_at*1000).toISOString().slice(0,10)+
      '. Use a Page token without an end date: extend the User token in the Access Token Debugger before you copy the Page token, or use a system user.'
    if (forms && Array.isArray(found.scopes) && !found.scopes.includes('leads_retrieval')) return 'This token cannot read leads. Create it with leads_retrieval.'
    return null
  } catch {return null}
}

/** Without this, Facebook never sends the Page's forms, comments or messages to the portal. One missing permission refuses the whole
    request, so it asks for less until Meta agrees. Returns what Meta will send, or nothing. */
export async function subscribePage(account:string,token:string,request=fetch,secret=process.env.CRM_META_APP_SECRET,forms=true) {
  try {
    for (const fields of forms ? ['leadgen,feed,messages','leadgen,feed','leadgen'] : ['leadgen,feed,messages','feed,messages','feed']) {
      const response=await request(graph()+account+'/subscribed_apps',{
        method:'POST',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(6000),
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:JSON.stringify({subscribed_fields:fields,
          ...(secret && {appsecret_proof:createHmac('sha256',secret).update(token).digest('hex')})}),
      })
      if (response.ok) return (await response.json()).success===true ? fields : ''
      await response.body?.cancel()
    }
  } catch { /* Not reached: the same as refused. */ }
  return ''
}

export async function sendConversion(job:ConversionJob,token:string,request=fetch) {
  try {
    const response=await request(graph()+job.dataset+'/events',{
      method:'POST',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000),
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({data:[{
        event_id:job.id,event_name:job.event,event_time:job.time,action_source:'system_generated',
        user_data:{lead_id:job.ref},custom_data:{event_source:'crm',lead_event_source:'Marketing Portal'},
      }]}),
    })
    if (response.ok) return (await response.json()).events_received===1 ? 'sent' : 'failed'
    await response.body?.cancel()
    return response.status===429 || response.status>=500 ? 'retry' : 'failed'
  } catch {return 'retry'}
}
