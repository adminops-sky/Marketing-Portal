import assert from 'node:assert/strict'
import test from 'node:test'
import { comparisonRange, isGoogleDate, presentMetrics } from './report-math.ts'

test('the prior interval has the same inclusive length across leap day', () => {
  assert.deepEqual(comparisonRange({ from: '2024-03-01', to: '2024-03-03' }), { from: '2024-02-27', to: '2024-02-29' })
  assert.equal(isGoogleDate('2024-02-30'), false)
})

test('ratios use components and preserve a zero denominator as unknown', () => {
  assert.equal(presentMetrics('ads', { spend: 1800, conversions: 2.5 }).costPerConversion, 720)
  assert.equal(presentMetrics('ga4', { engagedSessions: 20, sessions: 40 }).engagementRate, 50)
  assert.equal(presentMetrics('search_console', { impressions: 4, clicks: 1, positionWeight: 10 }).position, 2.5)
  assert.equal(presentMetrics('search_console', { impressions: 0, clicks: 0, positionWeight: 0 }).ctr, null)
})
