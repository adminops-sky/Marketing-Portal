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

// Without this, Facebook never sends the Page's forms, comments or messages to the portal.
export async function subscribePage(account:string,token:string,request=fetch,secret=process.env.CRM_META_APP_SECRET) {
  try {
    const response=await request(graph()+account+'/subscribed_apps',{
      method:'POST',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(6000),
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({subscribed_fields:'leadgen,feed,messages',
        ...(secret && {appsecret_proof:createHmac('sha256',secret).update(token).digest('hex')})}),
    })
    return response.ok && (await response.json()).success===true
  } catch {return false}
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
