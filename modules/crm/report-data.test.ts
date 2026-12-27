import { test } from 'node:test'
import assert from 'node:assert/strict'
import { change, closingRate, reportCsv, reportLink, reportSteps, reportTable, type ReportData } from './report-data.ts'

const totals = {inquiries:1,qualified:1,handoffs:0,won:1}
const data:ReportData = {
  zone:'Africa/Cairo',by:'campaign',canExport:true,money:false,from:'2026-03-01',to:'2026-03-31',unit:'day',
  totals,before:null,revenue:null,trend:[],teams:[],sources:[],pipelines:[],
  rows:[{...totals,label:' \t=SUM(1,2)"Sale"',revenue:[]}],
  meetings:{scheduled:0,unconfirmed:0,held:0,missing:0,noShow:0,cancelled:0},
  funnel:{now:{new:9,contacted:3,qualified:1,won:1,lost:1},before:null},
  speed:{attempt:30,contact:null,before:{attempt:null,contact:null}},
  deals:{open:1,lost:1,before:null,value:null,average:null,reasons:[{reason:'=Price',count:1}]},
  work:{by:'person',rows:[{id:'p1',label:'+Ann',calls:4,answered:3,held:1,qualified:1,handoffs:0,won:1,open:2,overdue:1,attempt:30,contact:null}]},
}

test('report downloads mask restricted revenue and escape formula cells',()=>{
  const csv = reportCsv(data,'Group: East')
  assert.ok(csv.includes(`"' \t=SUM(1,2)""Sale"""`))
  assert.ok(csv.includes('Group: East'))
  assert.ok(csv.includes(`"'+Ann","4","75%"`),'names and answer rates are safe text')
  assert.ok(csv.includes(`"'=Price"`))
  assert.doesNotMatch(csv,/value/i)
  const paid = {...data,money:true,revenue:[],rows:[{...data.rows[0],revenue:[{currency:'EGP',amount:1200000}]}]}
  assert.equal(reportTable(paid).rows[0].at(-1),'EGP 1,200,000')
})

test('changes need an earlier value to compare with',()=>{
  assert.equal(change(15,10),50)
  assert.equal(change(5,10),-50)
  assert.equal(change(5,0),null)
  assert.equal(change(5,undefined),null)
})

test('the steps from new to won say how many leads each one loses',()=>{
  assert.deepEqual(reportSteps(data.funnel.now).map(({label,count,drop})=>[label,count,drop]),
    [['New',9,null],['Contacted',3,67],['Qualified',1,67],['Won',1,0]])
  assert.deepEqual(reportSteps({new:0,contacted:0,qualified:0,won:0,lost:0}).map(step=>step.drop),[null,null,null,null])
  // A lead can be qualified without a logged contact. That is no loss.
  assert.equal(reportSteps({new:2,contacted:1,qualified:2,won:0,lost:0})[2].drop,0)
  assert.equal(closingRate(1,3),25)
  assert.equal(closingRate(0,0),null)
})

test('a number opens the list with the same filters and dates',()=>{
  const filter={period:'last30',by:'team',team:'East',source:'Meta'}
  assert.equal(reportLink('/w/a',filter,'leads',{has:'contacted'},'received'),'/w/a/crm/leads?team=East&source=Meta&has=contacted&received=last30')
  assert.equal(reportLink('/w/a',{...filter,period:'all'},'deals',{state:'won'},'closed'),'/w/a/crm/deals?team=East&source=Meta&state=won')
  assert.equal(reportLink('/w/a',filter,'deals',{state:'open'}),'/w/a/crm/deals?team=East&source=Meta&state=open','open deals have no date')
})
