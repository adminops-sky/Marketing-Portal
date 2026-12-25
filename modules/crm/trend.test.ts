import { trendCurve } from '../../lib/trend-curve.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inquiryTrend, sourceBreakdown } from './trend-data.ts'

test('daily totals follow workspace midnight, independent milestones and visible inquiries',()=>{
  const now = Date.parse('2027-01-31T23:36:00Z')
  const early = {received_at:'2027-01-01T10:00:00Z',qualified_at:'2027-01-31T18:00:00Z',handoff_at:'2027-01-31T22:20:00Z'}
  const recent = {received_at:'2027-01-31T23:30:00Z'}
  const {daily:result} = inquiryTrend([early,recent], now,'Africa/Cairo',7)
  assert.equal(result.length,7)
  assert.deepEqual(result[0],{day:'2027-01-26',inquiries:0,qualifications:0,handoffs:0})
  assert.deepEqual(result[5],{day:'2027-01-31',inquiries:0,qualifications:1,handoffs:0})
  assert.deepEqual(result[6],{day:'2027-02-01',inquiries:1,qualifications:0,handoffs:1})
  assert.deepEqual(inquiryTrend([early],now,'UTC',30).daily.at(-1),{day:'2027-01-31',inquiries:0,qualifications:1,handoffs:1})
})

test('daily trends cover DST without shifting dates or counting future entries',()=>{
  const now = Date.parse('2026-03-10T05:00:00Z')
  const {daily:data,sources} = inquiryTrend([{received_at:'2026-03-10T05:02:00Z'},{received_at:'invalid'}],now,'America/New_York',7)
  assert.deepEqual(sources,[])
  assert.deepEqual(data.map(row=>Number(row.day.slice(-2))),[4,5,6,7,8,9,10])
  assert.equal(data.reduce((total,row)=>total+row.inquiries,0),0)
})

test('sources count only receipts within the same local dates as the line',()=>{
  const now=Date.parse('2027-01-31T23:36:00Z')
  const leads=[
    {source:'Previous',received_at:'2027-01-25T21:59:59Z',qualified_at:'2027-01-31T12:00:00Z'},
    {source:'Website',received_at:'2027-01-25T22:00:00Z'},
    {source:'  Website ',received_at:'2027-01-27T08:00:00Z'},
    {source:' ',received_at:'2027-01-31T23:36:00Z'},
    {source:'Future',received_at:'2027-01-31T23:36:01Z'},
  ]
  const week=inquiryTrend(leads,now,'Africa/Cairo',7)
  assert.deepEqual(week.sources,[{source:'Website',count:2},{source:'Unspecified',count:1}])
  const month=inquiryTrend(leads,now,'Africa/Cairo',30)
  assert.equal(month.sources.find(row=>row.source==='Previous')?.count,1)
  for (const {sources,daily} of [week,month]) {
    assert.equal(sources.reduce((n,row)=>n+row.count,0),daily.reduce((n,row)=>n+row.inquiries,0))
    assert.equal(daily.reduce((n,row)=>n+row.qualifications,0),1)
  }
})

test('the donut keeps exact totals and details when there are more sources than colours',()=>{
  const rows=['Web','WhatsApp','Phone','Referral','Event','Ad'].map((source,i)=>({source,count:6-i}))
  assert.deepEqual(sourceBreakdown(rows.slice(0,5),5),{slices:rows.slice(0,5),others:[],total:20})
  const {slices,others,total}=sourceBreakdown(rows,5)
  assert.equal(total,21)
  assert.equal(slices.reduce((n,row)=>n+row.count,0),total)
  assert.deepEqual(slices.at(-1),{source:'2 more sources',count:3})
  assert.deepEqual(others,rows.slice(4))
})

test('smooth only when natural interpolation stays within recorded counts',()=>{
  assert.equal(trendCurve([1,3,4,6]),'natural')
  for (const data of [[2,0,0,4],[0,9,1,8],[3,3,4]]) assert.equal(trendCurve(data),'monotone')
  for (const data of [[0,0,0],[0,0,1],[15,0,0,0]]) assert.equal(trendCurve(data),'monotone')
  assert.equal(trendCurve([1,null,3]),'monotone')
  assert.equal(trendCurve([1,NaN,3]),'monotone')
})

test('server rollups keep the same period and source totals across lead pages',()=>{
  const {daily,sources}=inquiryTrend([],Date.parse('2026-12-21T17:00Z'),'Africa/Cairo',7,[
    {day:'2026-12-21',measure:'inquiries',count:120,source:'Social'},
    {day:'2026-12-21',measure:'inquiries',count:80,source:'Website'},
    {day:'2026-12-21',measure:'qualifications',count:52,source:null},
    {day:'2026-12-14',measure:'inquiries',count:10,source:'Outside'},
  ])
  assert.deepEqual(daily.at(-1),{day:'2026-12-21',inquiries:200,qualifications:52,handoffs:0})
  assert.equal(sourceBreakdown(sources,5).total,200)
})
