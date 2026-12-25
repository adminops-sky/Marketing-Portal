import { crmMetaApp } from '@/modules/crm/meta-app'
import { webhookConnections } from '@/modules/crm/meta-connections'
import { authenticated, deliveries, verifies } from '@/modules/crm/social-events'
import { receive } from '@/modules/crm/social-ingest'

type Route={params:Promise<{provider:string}>}
function reject(status:number) {return new Response(null,{status})}

export async function GET(request:Request,{params}:Route) {
  const q=new URL(request.url).searchParams
  if ((await params).provider!=='meta'||q.get('hub.mode')!=='subscribe'||!verifies(q.get('hub.verify_token')??'',(await crmMetaApp()).verification)) return reject(403)
  return new Response(q.get('hub.challenge'),{headers:{'Content-Type':'text/plain','Cache-Control':'no-store'}})
}

export async function POST(request:Request,{params}:Route) {
  const {provider}=await params
  if (!['meta','google','tiktok'].includes(provider)) return reject(404)
  if (!request.body||!request.headers.get('content-type')?.startsWith('application/json')) return reject(415)
  const reader=request.body.getReader()
  const chunks:Uint8Array[]=[]
  let size=0,raw:string,body:unknown,appSecret:string|undefined
  try {
    for (;;) {
      const {done,value}=await reader.read()
      if (done) break
      size+=value.length
      if (size>1_000_000) { await reader.cancel(); return reject(413) }
      chunks.push(value)
    }
    raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(Buffer.concat(chunks))
    if (provider==='meta') {
      const signature=request.headers.get('x-hub-signature-256')??''
      if (!/^sha256=[a-f0-9]{64}$/.test(signature)) return reject(403)
      appSecret=(await crmMetaApp()).secret
      if (!appSecret) return reject(503)
      if (!authenticated(raw,signature,appSecret)) return reject(403)
    }
    body=JSON.parse(raw)
  } catch {return reject(400)}
  let approved,events
  try {approved=await webhookConnections(provider,body,request.headers.get('authorization')??'')} catch {return reject(503)}
  try {events=deliveries(provider,body,approved,request.headers.get('authorization')??'')} catch {return reject(403)}
  try {
    for (let i=0;i<events.length;i+=4) await Promise.all(events.slice(i,i+4).map(event=>receive(event,appSecret)))
    return Response.json({accepted:true})
  } catch {return reject(503)}
}
