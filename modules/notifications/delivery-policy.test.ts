import assert from 'node:assert/strict'
import test from 'node:test'
import { envelope, openEnvelope, providerResult, retryDelay } from './delivery-policy.ts'

test('queues only transient provider failures and distinguishes removed push devices', () => {
  assert.equal(providerResult(429), 'rate_limited')
  assert.equal(providerResult(0), 'transient')
  assert.equal(providerResult(503), 'transient')
  assert.equal(providerResult(422), 'permanent')
  assert.equal(providerResult(410, true), 'expired')
  assert.equal(providerResult(410), 'permanent')
  assert.equal(providerResult(201), 'accepted')
})

test('retries honor provider hints, back off with jitter and have a five-attempt cap', () => {
  const now = Date.parse('2026-12-14T09:00:00Z')
  assert.equal(retryDelay('rate_limited', 1, '600', now, 0), 600)
  assert.equal(retryDelay('rate_limited', 1, 'Mon, 14 Dec 2026 09:12:00 GMT', now, 0), 720)
  assert.equal(retryDelay('transient', 2, null, now, 0.5), 135)
  assert.equal(retryDelay('transient', 5, null, now, 0), null)
  assert.equal(retryDelay('rate_limited', 1, '7201', now, 0), null)
  assert.equal(retryDelay('permanent', 1, null, now, 0), null)
})

test('stores only authenticated ciphertext and rejects the wrong key or invitation version', () => {
  const key = Buffer.alloc(32, 7)
  const { sealed, digest } = envelope('a'.repeat(64), key)
  assert.equal(sealed.includes('a'.repeat(64)), false)
  assert.equal(openEnvelope(sealed, digest, key), 'a'.repeat(64))
  assert.equal(openEnvelope(sealed, digest, Buffer.alloc(32, 8)), null)
  assert.equal(openEnvelope(sealed, '0'.repeat(64), key), null)
  assert.equal(openEnvelope((sealed[0] === 'A' ? 'B' : 'A') + sealed.slice(1), digest, key), null)
})
