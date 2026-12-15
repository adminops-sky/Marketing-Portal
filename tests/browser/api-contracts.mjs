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
    ['/api/search?q=one&q=two','GET',400],
    ['/api/notifications?view=not-a-view','GET',400],
    ['/api/notifications?view=count','GET',204],
    ['/api/notifications?view=bell','GET',401],
    ['/api/workspace-avatar?w=invalid','GET',404],
    ['/api/me/avatar','GET',401],
    ['/api/internal/google/sync','POST',404],
    ['/api/internal/meta/snapshots','POST',404],
  ]) {
    const response = await local(path,{method})
    assert.equal(response.status,status,path)
    assert.match(response.headers.get('cache-control') ?? '',/no-store/,path)
  }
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
