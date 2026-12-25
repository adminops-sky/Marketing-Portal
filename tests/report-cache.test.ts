import test from 'node:test'
import assert from 'node:assert/strict'
import { cachedAnalytics } from '../modules/google/report-cache.ts'

test('cache combines concurrent requests, encrypts data, scopes by grant and fails open on transport failure',async t=>{
  const config={UPSTASH_REDIS_REST_URL:'https://fixture.upstash.io',UPSTASH_REDIS_REST_TOKEN:'fixture'}
  let loads=0
  const commands:string[][]=[]
  const store=new Map<string,string>()
  const key=Buffer.alloc(32,1)
  const read=async()=>({total:++loads,account:'private-label'})
  const report=(revision='a')=>cachedAnalytics(key,['workspace',revision],read,config)
  t.mock.method(globalThis,'fetch',async (_url:string,init:RequestInit)=>{
    const args=JSON.parse(String(init.body))
    commands.push(args)
    const [,,,id,lock,owner,value]=args
    if (value===undefined) {
      if(store.has(id)) return Response.json({result:store.get(id)})
      if(store.has(lock))return Response.json({result:0})
      store.set(lock,owner)
      return Response.json({result:1})
    }
    if(store.get(lock)===owner){
      store.delete(lock)
      if(value)store.set(id,value)
    }
    return Response.json({result:1})
  })
  const [a,b]=await Promise.all([report(),report()])
  assert.equal(a?.total,1)
  assert.deepEqual(b,a)
  assert.equal(loads,1)
  assert.equal((await report('b'))?.total,2)
  assert.doesNotMatch(JSON.stringify(commands),/private-label|workspace/)
  t.mock.restoreAll()
  t.mock.method(globalThis,'fetch',async()=>{throw Error('offline')})
  assert.equal((await report())?.total,3)
  await assert.rejects(cachedAnalytics(key,['c'],async()=>{throw Error('provider')},config),/provider/)
})
