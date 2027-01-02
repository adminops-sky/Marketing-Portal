import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { dataLimits } from './data-limits.ts'

test('a failing read is asked once, and the shorter of two time limits ends it',async()=>{
  const real=globalThis.fetch
  let calls=0
  const client=(ms:number)=>createClient('http://127.0.0.1:1','key',{auth:{persistSession:false,autoRefreshToken:false},...dataLimits(ms)})
  try {
    globalThis.fetch=async()=>{ calls++; return new Response('{"message":"busy"}',{status:503,headers:{'Retry-After':'0'}}) }
    assert.equal((await client(1000).from('tasks').select()).status,503)
    assert.equal(calls,1)
    // A request that never answers ends with whichever limit comes first: the caller's or the client's.
    globalThis.fetch=(_,init)=>new Promise((_resolve,reject)=>{
      const signal=init?.signal
      signal?.addEventListener('abort',()=>reject(signal.reason))
    })
    const timed=async(work:PromiseLike<{error:unknown}>)=>{ const from=performance.now(); assert.ok((await work).error); return performance.now()-from }
    assert.ok(await timed(client(5000).from('tasks').select().abortSignal(AbortSignal.timeout(30)))<2000)
    assert.ok(await timed(client(30).from('tasks').select().abortSignal(AbortSignal.timeout(5000)))<2000)
    // The signed-in client leaves account requests alone. The service client limits those too.
    const limits:unknown[]=[]
    globalThis.fetch=async(_,init)=>{ limits.push(init?.signal); return new Response('{}') }
    await dataLimits(30,'/rest/').global.fetch('http://127.0.0.1:1/auth/v1/user')
    await dataLimits(30).global.fetch('http://127.0.0.1:1/auth/v1/admin/users')
    assert.deepEqual(limits.map(Boolean),[false,true])
    // A dropped connection is asked once more for the access check, and never for a change or after the time limit.
    const asked=async(name:string,ms=1000)=>{
      calls=0
      globalThis.fetch=async()=>{ if (++calls===1) { if (ms<100) await new Promise(done=>setTimeout(done,ms*2)); throw new TypeError('fetch failed') } return new Response('{}',{headers:{'Content-Type':'application/json'}}) }
      const {error}=await client(ms).rpc(name)
      return calls+(error ? ' failed' : ' ok')
    }
    assert.equal(await asked('portal_workspace_context'),'2 ok')
    assert.equal(await asked('crm_update'),'1 failed')
    assert.equal(await asked('portal_workspace_context',20),'1 failed')
    // The same when the busy database stopped the statement.
    const stopped=async(name:string)=>{
      calls=0
      globalThis.fetch=async()=>++calls===1 ? new Response('{"code":"57014","message":"canceling statement due to statement timeout"}',{status:500}) : new Response('{}',{headers:{'Content-Type':'application/json'}})
      const {error}=await client(1000).rpc(name)
      return calls+(error ? ' failed' : ' ok')
    }
    assert.equal(await stopped('crm_context'),'2 ok')
    assert.equal(await stopped('crm_update'),'1 failed')
  } finally { globalThis.fetch=real }
})
