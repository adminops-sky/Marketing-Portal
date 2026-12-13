import assert from 'node:assert/strict'
import { test } from 'node:test'

const origin = new URL(process.env.PORTAL_TEST_URL ?? 'http://localhost:3000')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname), 'Use a loopback test server')

test('invalid auth codes and forged forward headers produce only the configured login redirect', async () => {
  const response = await fetch(new URL('/auth/callback?code=invalid%2Fcode&next=%2F%2Fother.example.test',origin), {
    headers:{ 'X-Forwarded-Host':'other.example.test', 'X-Forwarded-Proto':'https' },
    redirect:'manual',
  })
  assert.equal(response.status,307)
  assert.equal(response.headers.get('location'),'http://localhost:3000/login?notice=confirmation')
  assert.equal(response.headers.get('referrer-policy'),'no-referrer')
  assert.match(response.headers.get('cache-control'),/no-store/)
})
