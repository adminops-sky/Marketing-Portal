import assert from 'node:assert/strict'
import test from 'node:test'
import { dashboardQuery, dashboardSections, initialSectionPeriod, pagePeriod, sectionPeriod, setPageRange, setSectionRange, taskAnalyticsSearch } from '../modules/workspace/dashboard-range.ts'
import { activityRangeDays,reportingDays } from '../modules/workspace/command-center-period.ts'

test('dashboard ranges round-trip by section and leave unrelated sections and query scopes independent',()=>{
  const query={'range-team-performance':'last7','range-task-analytics':'month','range-external':'ignored',status:'review'}
  const team=initialSectionPeriod('team-performance',query)
  const analytics=initialSectionPeriod('task-analytics',query)
  assert.equal(team.selection,'last7')
  assert.equal(analytics.selection,'month')
  assert.equal(activityRangeDays(team.period.date,team.period.end!),7)
  assert.equal(reportingDays(analytics.period).from_day.slice(-2),'01')
  assert.equal(dashboardQuery(query).toString(),'range-team-performance=last7&range-task-analytics=month')
  const other=initialSectionPeriod('work-queue',{...query,period:'day',date:'2026-01-10'})
  assert.equal(other.period.date,'2026-01-10')
  assert.ok(Object.keys(dashboardSections).includes('mission-review'))
})

test('custom ranges are inclusive Cairo dates with a bounded and valid selection',()=>{
  const custom=sectionPeriod('member-progress','custom:2024-04-25:2024-04-27',{})
  assert.ok(custom)
  assert.deepEqual(reportingDays(custom),{from_day:'2024-04-25',to_day:'2024-04-27'})
  assert.equal(sectionPeriod('member-progress','custom:2024-02-30:2024-03-02',{}),null)
  assert.equal(sectionPeriod('member-progress','custom:2024-04-27:2024-04-25',{}),null)
  assert.equal(sectionPeriod('member-progress','custom:2024-04-27:2025-04-25',{}),null)
  assert.equal(sectionPeriod('member-progress','custom:2099-01-01:2099-01-02',{}),null)
})

test('Task Analytics labels use whole prior periods and title search stays bounded',()=>{
  const yesterday=sectionPeriod('task-analytics','yesterday',{})!
  const previous=sectionPeriod('task-analytics','previousMonth',{})!
  // The same week as in the Time tracker, which starts on Sunday.
  assert.equal(new Date(sectionPeriod('task-analytics','week',{})!.date).getUTCDay(),0)
  const days=reportingDays(previous)
  assert.equal(activityRangeDays(reportingDays(yesterday).from_day,yesterday.today),2)
  assert.equal(days.from_day.slice(-2),'01')
  assert.ok(days.to_day<yesterday.today.slice(0,7)+'-01')
  assert.equal(taskAnalyticsSearch('  Review banner  '),'Review banner')
  assert.equal(taskAnalyticsSearch('x'.repeat(90)).length,80)
  assert.equal(taskAnalyticsSearch(['one','two']),'')
})

test('daily task and personal listening ranges include leap day and the final day',()=>{
  for (const section of ['mission-review','task-review','listening-activity'] as const) {
    const year=sectionPeriod(section,'custom:2024-01-01:2024-12-31',{})
    assert.ok(year)
    assert.deepEqual(reportingDays(year),{from_day:'2024-01-01',to_day:'2024-12-31'})
    assert.equal(sectionPeriod(section,'custom:2024-01-01:2025-01-01',{}),null)
  }
})

test('one choice at the top of the page dates every section, and a section can still differ',()=>{
  const query={range:'last7','range-team-performance':'previousMonth'}
  const page=pagePeriod(query,93)
  assert.equal(page.selection,'last7')
  assert.equal(activityRangeDays(page.period.date,page.period.end!),7)
  for (const section of ['member-progress','listening-activity','task-review'] as const) {
    assert.deepEqual(initialSectionPeriod(section,query),{period:page.period,selection:'default'})
  }
  assert.equal(initialSectionPeriod('team-performance',query).selection,'previousMonth')
  assert.equal(dashboardQuery(query).toString(),'range=last7&range-team-performance=previousMonth')
})

test('without a choice every section shows this month, also personal listening',()=>{
  const page=pagePeriod({},366)
  assert.equal(page.selection,'month')
  assert.equal(page.period.unit,'month')
  assert.deepEqual(initialSectionPeriod('listening-activity',{}).period,page.period)
  assert.equal(pagePeriod({range:'nonsense'},93).selection,'month')
  assert.equal(pagePeriod({range:'custom:2024-01-01:2024-12-31'},93).selection,'month')
  assert.equal(pagePeriod({range:'custom:2024-01-01:2024-12-31'},366).period.end,'2024-12-31')
})

test('an older address with its own dates still works until another period is chosen',()=>{
  const query={period:'range',from:'2026-01-05',to:'2026-01-09'}
  const page=pagePeriod(query,93)
  assert.equal(page.selection,'custom:2026-01-05:2026-01-09')
  assert.equal(initialSectionPeriod('team-totals',query).period.date,'2026-01-05')
  assert.equal(pagePeriod({period:'year',date:'2025'},93).selection,'')
  const params=new URLSearchParams({...query,'range-team-totals':'today',taskPage:'3',status:'review'})
  setPageRange(params,'last30')
  assert.equal(params.toString(),'status=review&range=last30')
  setPageRange(params,'month')
  assert.equal(params.toString(),'status=review')
  setSectionRange(params,'team-totals','today')
  assert.equal(params.toString(),'status=review&range-team-totals=today')
})
