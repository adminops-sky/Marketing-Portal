import assert from 'node:assert/strict'
import { createECDH, createPublicKey, verify } from 'node:crypto'
import test from 'node:test'
import { pushAddress, vapidConfig, vapidAuthorization } from './web-push.ts'

test('only accepts HTTPS endpoints at approved push providers', () => {
  assert.equal(pushAddress('https://fcm.googleapis.com/fcm/send/example')?.hostname, 'fcm.googleapis.com')
  assert.ok(pushAddress('https://updates.push.services.mozilla.com/wpush/v2/example'))
  assert.ok(pushAddress('https://web.push.apple.com/example'))
  for (const address of [
    'http://fcm.googleapis.com/fcm/send/example','https://fcm.googleapis.com.evil.test/fcm/send/example',
    'https://portal@fcm.googleapis.com/fcm/send/example','https://web.push.apple.com:8080/example',
    'https://127.0.0.1/fcm/send/example','https://fcm.googleapis.com/fcm/send/example#fragment',
    'https://fcm.googleapis.com/other-api/example',
  ]) assert.equal(pushAddress(address),null,address)
})

test('VAPID uses the push origin as audience and signs using ES256', () => {
  const server = createECDH('prime256v1')
  const point = server.generateKeys()
  // Node drops leading zero bytes, which happens to 1 key in 256.
  const config = vapidConfig(Buffer.from(server.getPrivateKey('hex').padStart(64,'0'),'hex').toString('base64url'),'ops@fixture.test')
  assert.ok(config)
  const now = 1_797_232_000
  const auth = vapidAuthorization(config,new URL('https://web.push.apple.com/example'),now)
  const match = /^vapid t=([^,]+), k=(.+)$/.exec(auth)
  assert.ok(match)
  assert.equal(match[2],point.toString('base64url'))
  const [header,claims,sig] = match[1].split('.')
  assert.deepEqual(JSON.parse(Buffer.from(claims,'base64url').toString()),{
    aud:'https://web.push.apple.com',exp:now+3600,sub:'mailto:ops@fixture.test',
  })
  const key = createPublicKey({key:{kty:'EC',crv:'P-256',
    x:point.subarray(1,33).toString('base64url'),y:point.subarray(33).toString('base64url')},format:'jwk'})
  assert.ok(verify('sha256',Buffer.from(header+'.'+claims),{key,dsaEncoding:'ieee-p1363'},Buffer.from(sig,'base64url')))
})
