import assert from 'node:assert/strict'
import test from 'node:test'
import { sendNotificationEmail } from './notification-email.ts'
import { providerResult, retryDelay } from './delivery-policy.ts'

test('transactional email repeats the same idempotency key and keeps the message generic', async t => {
  const captured: RequestInit[] = []
  const fetchMock = t.mock.method(globalThis,'fetch',async (url:string,request:RequestInit)=>{
    assert.equal(url,'https://api.resend.com/emails')
    captured.push(request)
    return captured.length===1
      ? new Response(null,{status:429,headers:{'Retry-After':'720'}})
      : new Response(null,{status:202})
  })
  const config={apiKey:'synthetic-key',from:'from@fixture.test',origin:'https://portal.fixture.test'}
  const first=await sendNotificationEmail(config,'recipient@fixture.test','one-job')
  assert.equal(retryDelay(providerResult(first.status),1,first.headers.get('retry-after'),0,0),720)
  const second=await sendNotificationEmail(config,'recipient@fixture.test','one-job')
  assert.equal(providerResult(second.status),'accepted')
  assert.equal(fetchMock.mock.callCount(),2)
  assert.deepEqual(captured.map(request=>new Headers(request.headers).get('idempotency-key')),
    ['portal-notification/one-job','portal-notification/one-job'])
  assert.equal(captured[0].redirect,'error')
  assert.deepEqual(JSON.parse(String(captured[0].body)),{
    from:'from@fixture.test',to:['recipient@fixture.test'],subject:'New Marketing Portal notification',
    text:'You have a new notification. Open your portal inbox: https://portal.fixture.test/notifications',
  })
})
