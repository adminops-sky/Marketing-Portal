import { createClient } from '@supabase/supabase-js'
import { after } from 'next/server'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { supabaseConfig } from '@/lib/config'
import type { ApplicationDatabase } from '@/lib/database'
import { removeObsoleteObjects } from '@/modules/integrations/asset-files'
import { cloudinaryConfig } from '@/modules/integrations/cloudinary'
import { authChallenge, authIssuer, connectorResource, matchesConnectorAudience } from '@/modules/integrations/urls'
import { jupiterMcp } from '@/modules/integrations/mcp-tools'

export const dynamic = 'force-dynamic'
const maxBody = 65536
const noStore = { 'Cache-Control': 'private, no-store' }

export async function POST(request: Request) {
  const env=supabaseConfig()
  const resource=connectorResource()
  if (!env || !resource) return new Response('Connector unavailable',{status:503,headers:noStore})
  const origin=request.headers.get('origin')
  if (origin && origin!==new URL(resource).origin) return new Response('Origin not allowed',{status:403,headers:noStore})
  const invalid = () => new Response('OAuth authorization required',{
    status:401,headers:{...noStore,'WWW-Authenticate':authChallenge(resource)},
  })
  const token=/^Bearer ([a-zA-Z0-9._-]{1,8192})$/i.exec(request.headers.get('authorization')??'')?.[1]
  if (!token) return invalid()
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??'')) {
    return new Response('Expected a JSON-RPC request',{status:415,headers:noStore})
  }
  if (Number(request.headers.get('content-length'))>maxBody) {
    return new Response('Request too large',{status:413,headers:noStore})
  }
  const boundedFetch:typeof fetch = (input,init) => fetch(input,{
    ...init,cache:'no-store',signal:AbortSignal.any([request.signal,AbortSignal.timeout(8000),...(init?.signal ? [init.signal] : [])]),
  })
  const db=createClient<ApplicationDatabase>(env.url,env.key,{
    auth:{autoRefreshToken:false,persistSession:false},
    accessToken:async ()=>token,
    global:{fetch:boundedFetch},
  })
  // A separate verifier avoids SDK configurations that disable auth methods when accessToken is supplied.
  const verifier=createClient(env.url,env.key,{auth:{autoRefreshToken:false,persistSession:false},global:{fetch:boundedFetch}})
  let verified
  try {
    verified = await verifier.auth.getClaims(token)
  } catch {
    return new Response('Authorization service unavailable',{status:503,headers:noStore})
  }
  const {data,error}=verified
  if (error && (error.status===0 || (error.status ?? 0)>=500)) {
    return new Response('Authorization service unavailable',{status:503,headers:noStore})
  }
  const claims=data?.claims
  if (error || !claims || claims.iss!==authIssuer(env.url) || !matchesConnectorAudience(claims.aud,resource) ||
      claims.role!=='authenticated' || typeof claims.client_id!=='string' || !claims.client_id || !claims.sub) return invalid()

  const reader=request.body?.getReader()
  if (!reader) return new Response('JSON-RPC body required',{status:400,headers:noStore})
  const buffer: Uint8Array[]=[]
  let size=0
  try {
    for (;;) {
      const read=await reader.read()
      if (read.done) break
      size+=read.value.byteLength
      if (size>maxBody) {
        await reader.cancel()
        return new Response('Request too large',{status:413,headers:noStore})
      }
      buffer.push(read.value)
    }
  } catch {
    return new Response('Could not read the request',{status:400,headers:noStore})
  } finally {
    reader.releaseLock()
  }
  let parsedBody: unknown
  try {
    parsedBody=JSON.parse(Buffer.concat(buffer).toString('utf8'))
  } catch {
    return Response.json({jsonrpc:'2.0',error:{code:-32700,message:'Parse error'},id:null},{status:400,headers:noStore})
  }

  const server=jupiterMcp(async (section,wid)=>{
    if (section==='signal_topics' && !wid) return {data:null,code:'42501'}
    const result=section==='signal_topics' && wid
      ? await db.rpc('read_agent_signal_topics',{resource,wid})
      : await db.rpc('read_agent_workspace',{resource,wid,section})
    return {data:result.data,code:result.error ? result.error.code || 'read_failed' : undefined}
  },{
    async operate(wid,operation,payload) {
      const {data,error}=await db.rpc('agent_workspace_operation',{resource,wid,operation,payload})
      if (operation==='delete_task' && !error && cloudinaryConfig()) after(()=>removeObsoleteObjects(wid))
      return {data,code:error?.code}
    },
    async classifications(wid) {
      const {data,error}=await db.rpc('agent_competitor_classifications',{resource,wid})
      return {data,code:error?.code}
    },
    async saveClassification(wid,category_name,description) {
      const {data,error}=await db.rpc('save_agent_competitor_classification',{resource,wid,category_name,description})
      return {data,code:error?.code}
    },
  })
  const transport=new WebStandardStreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true})
  try {
    await server.connect(transport)
    const response=await transport.handleRequest(request,{parsedBody})
    const headers=new Headers(response.headers)
    headers.set('Cache-Control',noStore['Cache-Control'])
    // The stateless JSON transport can be closed once its response is fully read.
    const body=response.body ? await response.arrayBuffer() : null
    return new Response(body,{status:response.status,headers})
  } catch {
    return Response.json({jsonrpc:'2.0',error:{code:-32603,message:'Connector temporarily unavailable'},id:null},
      {status:503,headers:noStore})
  } finally {
    await server.close().catch(()=>console.warn('MCP connection cleanup failed'))
  }
}

export function GET() {
  return new Response('This connector accepts stateless POST requests.',{status:405,headers:{...noStore,Allow:'POST'}})
}
