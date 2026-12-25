import assert from 'node:assert/strict'
import test from 'node:test'
import { googleReportCsv } from '../modules/google/report-csv.ts'
import { googleInsights } from '../modules/google/insights.ts'
import { presentMetrics, sumMetrics } from '../modules/google/report-math.ts'
import { compareReportNumbers, googlePeakDay } from '../modules/google/report-presentation.ts'

function period(from,totals) {
  return {range:{from,to:from},complete:true,coveredDays:1,expectedDays:1,totals,trend:[{date:from,metrics:totals}]}
}

test('Search Console weights position and CTR by impressions and preserves coverage and CSV quoting',()=>{
  const metrics=presentMetrics('search_console',sumMetrics([
    {impressions:300,clicks:20,positionWeight:600},{impressions:100,clicks:20,positionWeight:600},
  ],true))
  assert.equal(metrics.position,3)
  assert.equal(metrics.ctr,10)
  const report={client:{name:'=test,"client"'},mapping:{resourceId:'sc-domain:example.test',timezone:'America/Los_Angeles'},
    source:'search_console',current:period('2026-01-02',metrics),previous:period('2026-01-01',{clicks:55}),rows:[
      {grain:'detail',dimensions:[{key:'query',label:'campaign'}],metrics:{clicks:5,impressions:200,ctr:2.5},previous:{clicks:20}},
    ]}
  const csv=googleReportCsv(report)
  assert.ok(csv.includes('"\'=test,""client"""'))
  assert.ok(csv.includes('"America/Los_Angeles"'))
  assert.ok(csv.includes('"Yes","total","","40","400","10","3"'))
  assert.ok(csv.includes('"query=campaign","20","","",""'))
  assert.match(googleInsights(report).join(' '),/2.50% CTR.*lost 15 clicks/)
  assert.equal(googleReportCsv({...report,mapping:null}),null)
})

test('GA4 omits daily distinct user sums and incomplete engagement details across a mixed-history range',()=>{
  const totals=presentMetrics('ga4',sumMetrics([
    {users:20,sessions:24,activeUsers:18,engagementSeconds:113,newUsers:12,keySessions:3},
    {users:25,sessions:26,keySessions:2},
  ],false))
  assert.equal(totals.users,undefined)
  assert.equal(totals.activeUsers,undefined)
  assert.equal(totals.newUsers,undefined)
  assert.equal(totals.engagementSeconds,undefined)
  assert.equal(totals.sessionKeyEventRate,10)
  const report={source:'ga4',current:period('2026-04-12',totals),previous:period('2026-04-11',{sessions:71}),
    rows:[{grain:'detail',dimensions:[{key:'landingPage',label:'/demo'}],metrics:{engagementRate:40},previous:{engagementRate:50}}]}
  assert.match(googleInsights(report).join(' '),/50 sessions.*71.*demo.*50.0% to 40.0%/)
  assert.equal(googleInsights({...report,detailLimited:true}).length,1)
  report.current.complete=false
  assert.deepEqual(googleInsights(report),[])
})

test('Ads recommendations require observed conversions and sort missing readings last in both directions',()=>{
  const report={source:'ads',mapping:{currency:'EGP'},current:period('2026-04-12',{}),previous:period('2026-04-11',{}),
    rows:[{grain:'campaign',dimensions:[{label:'No signal'}],metrics:{spend:450}},
      {grain:'campaign',dimensions:[{label:'Spring'}],metrics:{spend:260,conversions:0}}]}
  const insight=googleInsights(report).join(' ')
  assert.match(insight,/Spring.*EGP.*260/)
  assert.doesNotMatch(insight,/No signal/)
  assert.equal(compareReportNumbers(null,1,'asc'),1)
  assert.equal(compareReportNumbers(null,1,'desc'),1)
  assert.equal(googlePeakDay('ads',{complete:false,trend:report.current.trend}),null)
})

test('Search Console suggestions respect the impression threshold and unavailable baselines',()=>{
  const report={source:'search_console',current:period('2026-04-12',{ctr:3}),previous:period('2026-04-11',{}),
    rows:[{grain:'detail',dimensions:[{key:'query',label:'Eligible'}],metrics:{impressions:100,ctr:1}},
      {grain:'detail',dimensions:[{key:'query',label:'Low sample'}],metrics:{impressions:99,ctr:0}},
      {grain:'detail',dimensions:[{key:'query',label:'Equal CTR'}],metrics:{impressions:600,ctr:3}}]}
  assert.equal(googleInsights(report).length,1)
  assert.match(googleInsights(report)[0],/Eligible.*100 impressions/)
  assert.deepEqual(googleInsights({...report,detailLimited:true}),[])
  report.current.totals.ctr=null
  assert.deepEqual(googleInsights(report),[])
})

test('GA4 recommendations do not report movement when both displayed rates are identical',()=>{
  const report={source:'ga4',current:period('2026-04-12',{}),previous:period('2026-04-11',{}),
    rows:[{grain:'detail',dimensions:[{key:'landingPage',label:'/launch'}],
      metrics:{engagementRate:40.002},previous:{engagementRate:40.001}}]}
  assert.deepEqual(googleInsights(report),[])
})
