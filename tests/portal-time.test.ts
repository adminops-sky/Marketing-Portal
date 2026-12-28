import assert from 'node:assert/strict'
import test from 'node:test'
import { daysLate, formatPortalTime } from '../lib/portal-time.ts'

test('Cairo timestamps keep stable English punctuation for SSR and hydration', () => {
  assert.equal(formatPortalTime('2026-12-07T10:37:19.471153+00:00'), 'Dec 7, 2026, 12:37 PM')
  assert.equal(formatPortalTime('2026-12-31T22:00:00Z'), 'Jan 1, 2027, 12:00 AM')
  assert.equal(formatPortalTime(new Date('2026-07-03T06:05:00Z')), 'Jul 3, 2026, 9:05 AM')
})

test('a due date says by how many days it is late, and nothing on the day itself', () => {
  assert.equal(daysLate('2026-12-27', '2026-12-28'), '1 day late')
  assert.equal(daysLate('2026-12-31', '2027-01-12'), '12 days late')
  assert.equal(daysLate('2026-12-28', '2026-12-28'), '')
  assert.equal(daysLate('2026-12-29', '2026-12-28'), '')
})
