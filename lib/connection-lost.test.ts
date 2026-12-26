import assert from 'node:assert/strict'
import test from 'node:test'
import { connectionLost } from './connection-lost.ts'

test('only an unreachable server becomes a retry message', () => {
  assert.match(connectionLost(new TypeError('Failed to fetch')), /try again/)
  const redirect = Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT;push;/login;307;' })
  assert.throws(() => connectionLost(redirect), error => error === redirect)
})
