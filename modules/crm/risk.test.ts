import test from 'node:test'
import assert from 'node:assert/strict'
import { duration, riskLevel, riskReason, type Risk } from './risk.ts'

const now=Date.parse('2027-03-10T12:00:00Z')
const ago=(hours:number)=>new Date(now-hours*3600000).toISOString()

test('the badge names the rule that matched and since when',()=>{
  const cases:[Risk,string,string][]=[
    [{rule:'late',at:ago(50)},'high','Follow-up is 2 days late'],
    [{rule:'attempt',at:ago(3)},'high','No call for 3 hours'],
    [{rule:'quiet',at:ago(24*6)},'high','No contact for 6 days, nothing planned'],
    [{rule:'unplanned',at:null},'medium','Nothing planned'],
    [{rule:'silent',at:ago(24*3+1)},'medium','No contact for 3 days'],
  ]
  for (const [risk,level,reason] of cases) {
    assert.equal(riskLevel(risk),level)
    assert.equal(riskReason(risk,now),reason)
  }
  assert.equal(riskLevel(null),'low')
  assert.equal(riskLevel(undefined),'low')
})

test('time uses the largest unit that fits',()=>{
  assert.equal(duration(20000),'1 minute')
  assert.equal(duration(59*60000),'59 minutes')
  assert.equal(duration(3600000),'1 hour')
  assert.equal(duration(48*3600000),'2 days')
})
