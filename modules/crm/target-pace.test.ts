import test from 'node:test'
import assert from 'node:assert/strict'
import { pace, periodTitle, shiftPeriod, shortList } from './target-pace.ts'

test('a target says what is expected by today and what each day still needs',()=>{
  const target={amount:20,actual:4,elapsed:.5,left:10}
  assert.deepEqual(pace(target),{share:.2,expected:10,perDay:2,status:'Behind pace'})
  assert.deepEqual(pace({...target,actual:10}),{share:.5,expected:10,perDay:1,status:'On pace'})
  assert.deepEqual(pace({...target,actual:25}),{share:1.25,expected:10,perDay:0,status:'Reached'})
  // The period is over, or has not begun.
  assert.deepEqual(pace({...target,elapsed:1,left:0}),{share:.2,expected:20,perDay:null,status:'Missed'})
  assert.deepEqual(pace({...target,actual:0,elapsed:0}),{share:0,expected:0,perDay:2,status:''})
  // Nobody closes a third of a deal, so the need is rounded up.
  assert.equal(pace({amount:10,actual:0,elapsed:0,left:3}).perDay,4)
})

test('a short list starts with every target behind pace and fills up to five',()=>{
  const ids=(...late:boolean[])=>shortList(late.map((behind,id)=>({id,amount:20,actual:behind ? 0 : 20,elapsed:.5,left:10}))).map(({id})=>id)
  assert.deepEqual(ids(false,false,false,false,false,true,false),[5,0,1,2,3])
  assert.deepEqual(ids(true,true,true,false,true,true,true),[0,1,2,4,5,6])
})

test('weeks, months and quarters have a name and a neighbour',()=>{
  assert.equal(periodTitle('week','2026-12-28'),'28 Dec 2026 – 3 Jan 2027')
  assert.equal(periodTitle('month','2026-12-01'),'December 2026')
  assert.equal(periodTitle('quarter','2026-10-01'),'Q4 2026')
  assert.equal(shiftPeriod('week','2026-12-28',1),'2027-01-04')
  assert.equal(shiftPeriod('month','2026-01-01',-1),'2025-12-01')
  assert.equal(shiftPeriod('quarter','2026-10-01',1),'2027-01-01')
})
