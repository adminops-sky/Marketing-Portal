import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reportCsv, reportTables, type ReportData } from './report-data.ts'

test('report downloads use the displayed filter, mask restricted revenue and escape formula cells',()=>{
  const totals = {inquiries:1,qualified:1,handoffs:0,won:1}
  const data:ReportData = {
    month:'2026-03',zone:'Africa/Cairo',canExport:true,totals,
    campaigns:[{...totals,label:' \t=SUM(1,2)"Sale"'},{...totals,label:'Other'}],
    agents:[],pipelines:[],
    meetings:{scheduled:0,unconfirmed:0,held:0,missing:0,submitted:0,noShow:0,cancelled:0},
  }
  const csv = reportCsv(data,' sale ')
  assert.equal(reportTables(data,' sale ')[0].rows.length,1)
  assert.ok(csv.includes(`"' \t=SUM(1,2)""Sale"""`))
  assert.doesNotMatch(csv,/Other|revenue/)
})
