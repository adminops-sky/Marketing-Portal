import assert from 'node:assert/strict'
import { test } from 'node:test'

const origin = new URL(process.env.PORTAL_TEST_URL ?? 'http://127.0.0.1:3216')
assert.ok(['127.0.0.1','localhost','[::1]'].includes(origin.hostname),'Use a loopback test server')
const local = (path,options) => fetch(new URL(path,origin),{redirect:'manual',...options})

test('catalog has no registered API consumer and returns the normal 404', async ()=>{
  const response = await local('/api/website/catalog')
  assert.equal(response.status,404)
  assert.match(await response.text(),/Page unavailable/)
})

test('anonymous access, malformed search and inactive workers get safe terminal statuses', async ()=>{
  for (const [path,method,status] of [
    ['/api/search?q=launch','GET',401],
    ['/api/platform/invitation-workspaces?q=launch','GET',401],
    ['/api/platform/invitation-workspaces?after=invalid','GET',400],
    ['/api/search?q=one&q=two','GET',400],
    ['/api/notifications?view=not-a-view','GET',400],
    ['/api/notifications?view=count','GET',204],
    ['/api/notifications?view=bell','GET',401],
    ['/api/workspace-avatar?w=invalid','GET',404],
    ['/api/workspace-avatar?u=d5000000-0000-4000-8000-000000000001&v=dde00000-1111-4222-8333-012345678901','GET',401],
    ['/api/me/avatar','GET',401],
    ['/api/internal/google/sync','POST',404],
    ['/api/internal/meta/snapshots','POST',401],
  ]) {
    const response = await local(path,{method})
    assert.equal(response.status,status,path)
    assert.match(response.headers.get('cache-control') ?? '',/no-store/,path)
  }
})

test('scheduled social sync shares one Vault read per batch and settles unconfigured accounts independently',async()=>{
  const secret=process.env.META_SNAPSHOT_CRON_SECRET
  assert.ok(secret?.length>=32)
  const fixture=new URL('http://127.0.0.1:'+(process.env.PORTAL_FIXTURE_PORT??54328)+'/fixture-social-worker')
  const stats=async()=> (await fetch(fixture)).json()
  const before=await stats()
  const response=await local('/api/internal/meta/snapshots',{method:'POST',headers:{Authorization:'Bearer '+secret}})
  assert.equal(response.status,200)
  assert.deepEqual(await response.json(),{attempted:4,captured:0})
  const after=await stats()
  assert.equal(after.reads-before.reads,1)
  assert.deepEqual(after.settled.slice(before.settled.length).map(([,outcome])=>outcome),Array(4).fill('unavailable'))
})

test('notification mutations require the configured origin and one bounded target', async ()=>{
  const wrong = await local('/api/notifications?id=1',{
    method:'POST',headers:{Origin:origin.origin},
  })
  assert.equal(wrong.status,403)
  const malformed = await local('/api/notifications?id=1&id=2',{
    method:'POST',headers:{Origin:'http://localhost:3000'},
  })
  assert.equal(malformed.status,400)
})

test('unconfigured social callbacks and the local production connector fail closed', async ()=>{
  for (const [path,method] of [
    ['/api/auth/google/callback','GET'],
    ['/api/auth/meta/callback','GET'],
    ['/api/auth/tiktok/callback','GET'],
    ['/api/mcp','POST'],
  ]) {
    const response=await local(path,{method})
    assert.equal(response.status,503,path)
    assert.equal(response.headers.get('location'),null,path)
    assert.match(response.headers.get('cache-control') ?? '',/no-store/,path)
  }
})

test('both Apple home screen paths return the portal PNG and login advertises it',async()=>{
  const html=await (await local('/login')).text()
  for(const path of ['/apple-touch-icon.png','/apple-touch-icon-precomposed.png']){
    const response=await local(path)
    assert.equal(response.status,200,path)
    assert.equal(response.headers.get('content-type'),'image/png')
    const bytes=Buffer.from(await response.arrayBuffer())
    assert.equal(bytes.toString('hex',0,8),'89504e470d0a1a0a')
    assert.equal(bytes.readUInt32BE(16),180)
    assert.equal(bytes.readUInt32BE(20),180)
  }
  assert.match(html,/rel="apple-touch-icon"[^>]+href="\/apple-touch-icon.png"/)
})
