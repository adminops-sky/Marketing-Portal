import assert from 'node:assert/strict'
import test from 'node:test'
import { formatPortalTime } from '../lib/portal-time.ts'

test('Cairo timestamps keep stable English punctuation for SSR and hydration', () => {
  assert.equal(formatPortalTime('2026-12-07T10:37:19.471153+00:00'), 'Dec 7, 2026, 12:37 PM')
  assert.equal(formatPortalTime('2026-12-31T22:00:00Z'), 'Jan 1, 2027, 12:00 AM')
  assert.equal(formatPortalTime(new Date('2026-07-03T06:05:00Z')), 'Jul 3, 2026, 9:05 AM')
})
