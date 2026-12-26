import { test } from 'node:test'
import assert from 'node:assert/strict'
import { change, reportCsv, reportTable, type ReportData } from './report-data.ts'

const totals = {inquiries:1,qualified:1,handoffs:0,won:1}
const data:ReportData = {
  zone:'Africa/Cairo',by:'campaign',canExport:true,money:false,from:'2026-03-01',to:'2026-03-31',unit:'day',
  totals,before:null,revenue:null,trend:[],teams:[],sources:[],pipelines:[],
  rows:[{...totals,label:' \t=SUM(1,2)"Sale"',revenue:[]}],
  meetings:{scheduled:0,unconfirmed:0,held:0,missing:0,noShow:0,cancelled:0},
}

test('report downloads mask restricted revenue and escape formula cells',()=>{
  const csv = reportCsv(data,'Group: East')
  assert.ok(csv.includes(`"' \t=SUM(1,2)""Sale"""`))
  assert.ok(csv.includes('Group: East'))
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
