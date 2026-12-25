import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareReportNumbers, googlePeakDay, reportPeriod } from './report-presentation.ts'

const now = '2026-12-05'

test('defaults to the last 28 completed days', () => {
  assert.deepEqual(reportPeriod(undefined, undefined, now), {
    from: '2026-11-07', to: '2026-12-04', invalid: false,
  })
})

test('validates inclusive dates and keeps entered values available after an error', () => {
  assert.deepEqual(reportPeriod('2026-02-28', '2026-03-02', now), {
    from: '2026-02-28', to: '2026-03-02', invalid: false,
  })
  for (const period of [
    ['2026-02-31', '2026-03-02'],
    ['2026-10-01', '2026-09-01'],
    ['2026-12-01', '2026-12-06'],
    ['2025-01-01', '2026-12-04'],
  ]) {
    assert.equal(reportPeriod(period[0], period[1], now).invalid, true)
  }
})

test('sorts measured zeros with numbers and places unavailable values last in either direction', () => {
  const values = [null, 8, 0, -2, undefined]
  assert.deepEqual([...values].sort((a, b) => compareReportNumbers(a, b, 'asc')), [-2, 0, 8, null, undefined])
  assert.deepEqual([...values].sort((a, b) => compareReportNumbers(a, b, 'desc')), [8, 0, -2, null, undefined])
  assert.equal(compareReportNumbers(undefined, 0, 'desc'), 1)
})

test('peak insights require a complete period and non-flat observations',()=>{
  const trend = [{date:'2026-12-01',metrics:{clicks:4,sessions:6}},{date:'2026-12-02',metrics:{clicks:8,sessions:6}}]
  assert.equal(googlePeakDay('search_console',{complete:false,trend}), null)
  assert.equal(googlePeakDay('ga4',{complete:true,trend}), null)
  assert.equal(googlePeakDay('ads',{complete:true,trend}), null)
  assert.equal(googlePeakDay('search_console',{complete:true,trend}), 'Clicks peaked at 8 on Dec 2, 2026.')
})

test('each Google headline appears in one related group, preserving CSV and detail metrics', async () => {
  const { headlineGroups, sourceMetrics } = await import('./report-presentation.ts')
  for (const source of ['ads', 'ga4', 'search_console'] as const) {
    const groups = headlineGroups[source]
    assert.deepEqual(groups.flatMap(group => group.metrics).sort(), [...sourceMetrics[source]].sort())
    assert.ok(groups.every(group => group.metrics.length <= 4 && group.metrics.length >= 2))
  }
})
