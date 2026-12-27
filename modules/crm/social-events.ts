import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { metaGraphVersion } from '../meta/oauth.ts'
import type { Binding } from './social-connections.ts'

export type Delivery={binding:Binding;payload:Record<string,string>}
type Row=Record<string,unknown>
function row(value:unknown):Row {
  return value && typeof value==='object' && !Array.isArray(value) ? value as Row : {}
}
function rows(value:unknown) {return Array.isArray(value)?value.map(row):[]}
function str(v:unknown) {return typeof v==='string'?v.trim():Number.isSafeInteger(v)?String(v):''}
function iso(value:unknown) {
  const n=Number(value)
  const date=new Date(n>0 ? n*(n<1e12?1000:1) : str(value))
  return Number.isFinite(date.getTime())?date.toISOString():''
}
function matches(a:string,b:string|undefined) {
  return !!b && Buffer.byteLength(a)===Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a),Buffer.from(b))
}
export function authenticated(raw:string,signature:string,secret?:string) {
  return !!secret && matches(signature,'sha256='+createHmac('sha256',secret).update(raw).digest('hex'))
}
export function verifies(value:string,expected=process.env.CRM_META_VERIFY_TOKEN) {return matches(value,expected)}

function formAllowed(b:Binding,id:string) {return !b.forms?.length || b.forms.includes(id)}
export function formPages(body:unknown) {
  const data=row(body)
  return data.object==='page'?rows(data.entry).filter(e=>rows(e.changes).some(c=>c.field==='leadgen')).map(e=>str(e.id)):[]
}
export function eventAccounts(body:unknown) {
  const data=row(body)
  const ids=rows(data.entry).flatMap(entry=>data.object==='whatsapp_business_account'
    ? rows(entry.changes).filter(c=>c.field==='messages').map(c=>str(row(row(c.value).metadata).phone_number_id))
    : data.object==='page'||data.object==='instagram' ? [str(entry.id)] : [])
  return [...new Set(ids.filter(id=>/^\d{1,80}$/.test(id)))]
}
export function senderKey(provider:string,body:unknown,authorization:string) {
  return provider==='google'?str(row(body).google_key):provider==='tiktok'&&authorization.startsWith('Bearer ')?authorization.slice(7):''
}

export function deliveries(provider:string,body:unknown,list:Binding[],auth=''):Delivery[] {
  const data=row(body), out:Delivery[]=[]
  if (provider==='google'||provider==='tiktok') {
    const google=provider==='google'
    const binding=list.find(b=>b.channel===provider && (google ? matches(str(data.google_key),b.token) :
      matches(auth,'Bearer '+b.token) && b.account===str(data.advertiser_id)))
    const form=str(data.form_id),ref=str(data.lead_id)
    if (!binding || !form || !formAllowed(binding,form) || !ref) throw Error('Unapproved form')
    if (data.is_test===true) return []
    const field=(id:string)=>str(rows(data.user_column_data).find(v=>v.column_id===id)?.string_value)
    const name=google ? field('FULL_NAME')||[field('FIRST_NAME'),field('LAST_NAME')].join(' ').trim() : str(data.name)
    return [{binding,payload:{ref,form,name,phone:google?field('PHONE_NUMBER'):str(data.phone),
      interest:str(data.interest),campaign:str(data.campaign_id),ad:str(data.ad_id??data.creative_id),
      received:iso(data.create_time??data.lead_submit_time)}}]
  }
  if (provider!=='meta') throw Error('Unknown provider')
  for (const entry of rows(data.entry)) {
    const account=str(entry.id), ig=data.object==='instagram'
    const source=(channel:Binding['channel'],id=account)=>list.find(b=>b.channel===channel && b.account===id)
    if (data.object==='page'||ig) {
      const binding=source(ig?'ig_dm':'messenger')
      if (binding) for (const m of rows(entry.messaging)) {
        const message=row(m.message),sender=str(row(m.sender).id),ref=str(message.mid)
        if (ref && !message.is_echo && !message.is_deleted && sender && sender!==account && str(row(m.recipient).id)===account)
          out.push({binding,payload:{ref,sender,received:iso(m.timestamp)}})
      }
    }
    for (const change of rows(entry.changes)) {
      const v=row(change.value)
      if (data.object==='whatsapp_business_account' && change.field==='messages') {
        const id=str(row(v.metadata).phone_number_id), tracking=source('whatsapp',id), ads=source('ctwa',id)
        for (const status of rows(v.statuses)) {
          if (tracking && status.status==='sent' && str(status.id) && iso(status.timestamp) && str(status.recipient_id))
            out.push({binding:tracking,payload:{id:str(status.id),outcome:'Sent',phone:'+'+str(status.recipient_id),at:iso(status.timestamp)}})
        }
        for (const msg of rows(v.messages)) {
          const sender=str(msg.from),ref=str(msg.id),at=iso(msg.timestamp),referral=row(msg.referral)
          if (!sender || !ref || !at || !['text','audio','image','video','document','location','button','interactive','contacts','sticker'].includes(str(msg.type))) continue
          const phone='+'+sender
          // A referral opens a new inquiry. Do not count it as a reply to an older one.
          if (referral.source_type==='ad' && str(referral.source_id)) {
            const contact=rows(v.contacts).find(c=>str(c.wa_id)===sender)
            if (ads) out.push({binding:ads,payload:{ref,phone,name:str(row(contact?.profile).name),received:at,ad:str(referral.source_id)}})
          } else if (tracking) out.push({binding:tracking,payload:{id:ref,outcome:'Reply',phone,at}})
        }
      } else if (change.field==='leadgen' && data.object==='page') {
        const ref=str(v.leadgen_id),form=str(v.form_id)
        const binding=list.find(b=>(b.channel==='fb_form'||b.channel==='ig_form') && b.account===account && b.forms?.includes(form))
        if (binding && /^\d+$/.test(ref) && (!v.page_id||str(v.page_id)===account))
          out.push({binding,payload:{ref,form,ad:str(v.ad_id),received:iso(v.created_time)}})
      } else if (ig ? change.field==='comments' : data.object==='page' && change.field==='feed' && v.item==='comment' && v.verb==='add') {
        const binding=source(ig?'ig_comment':'fb_comment'),sender=str(row(v.from).id),ref=str(v.comment_id??v.id)
        if (binding && ref && sender!==account)
          out.push({binding,payload:{ref,sender,name:str(row(v.from).name??row(v.from).username),
            excerpt:str(v.text??v.message).slice(0,300),received:iso(v.created_time??entry.time)}})
      }
    }
  }
  return out
}

const contactAnswers=['phone_number','full_name','first_name','last_name','interest']

/** The questions a form asks besides the contact, as one readable note. */
export const otherAnswers=(fields:unknown)=>rows(fields).filter(field=>!contactAnswers.includes(str(field.name)))
  .flatMap(({name,values})=>{
    const answer=Array.isArray(values) ? values.map(str).filter(Boolean).join(', ') : ''
    return answer ? [str(name).replaceAll('_',' ')+': '+answer] : []
  }).join('\n').slice(0,2000)

export async function fetchForm({binding,payload}:Delivery,secret=process.env.CRM_META_APP_SECRET):Promise<Record<string,string>> {
  if (!['fb_form','ig_form'].includes(binding.channel) || !/^\d+$/.test(payload.ref) || !binding.token ||
    !binding.forms?.includes(payload.form)) throw Error('Invalid form reference')
  const version=metaGraphVersion(process.env.META_GRAPH_VERSION)
  const url=new URL('https://graph.facebook.com/'+version+'/'+payload.ref)
  url.searchParams.set('fields','id,form_id,field_data,created_time,campaign_id,ad_id')
  if (secret)
    url.searchParams.set('appsecret_proof',createHmac('sha256',secret).update(binding.token).digest('hex'))
  try {
    const response=await fetch(url,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(6000),
      headers:{Authorization:'Bearer '+binding.token}})
    if (!response.ok) throw Error('Unavailable')
    const lead=row(await response.json())
    if (str(lead.id)!==payload.ref||str(lead.form_id)!==payload.form||!Array.isArray(lead.field_data)) throw Error('Wrong form')
    const field=(key:string)=>{
      const values=rows(lead.field_data).find(f=>f.name===key)?.values
      return Array.isArray(values)?str(values[0]):''
    }
    return {ref:payload.ref,form:payload.form,received:iso(lead.created_time)||payload.received,
      campaign:str(lead.campaign_id),ad:str(lead.ad_id)||payload.ad,phone:field('phone_number'),
      name:field('full_name')||[field('first_name'),field('last_name')].join(' ').trim(),interest:field('interest'),note:otherAnswers(lead.field_data)}
  } catch {return {...payload,fetchFailed:'true'}}
}
