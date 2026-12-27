import assert from 'node:assert/strict'
import test from 'node:test'
import { describeRange } from '../modules/crm/filters.ts'
import { displayTime } from '../modules/crm/journey.ts'
import { periodTitle } from '../modules/crm/target-pace.ts'
import { dayText } from './portal-time.ts'

// Node writes "9 Sept" and Safari "9 Sep" or "9 Sep at 09:08", so September shows when a browser picks the words.
test('a date reads the same in every browser', () => {
  assert.equal(displayTime('2026-09-09T06:08:51Z'), '9 Sep, 09:08')
  assert.equal(describeRange('2026-09-01..2026-09-09'), '1 Sep 2026 – 9 Sep 2026')
  assert.equal(periodTitle('week', '2026-09-07'), '7 Sep 2026 – 13 Sep 2026')
})

test('a date follows the time zone of the workspace', () => {
  const at = '2026-12-31T22:30:00Z'
  assert.equal(dayText(at, 'UTC'), '31 Dec 2026')
  assert.equal(dayText(at, 'Africa/Cairo', { time: true }), '1 Jan 2027, 00:30')
  assert.equal(dayText(at, 'Africa/Cairo', { year: false }), '1 Jan')
})

test('a missing or broken date shows a dash and never stops the page', () => {
  assert.equal(dayText('no date', 'UTC'), '—')
  assert.equal(displayTime('', 'Africa/Cairo'), '—')
})
