import { trendCurve } from '../../lib/trend-curve.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

test('smooth only when natural interpolation stays within recorded counts',()=>{
  assert.equal(trendCurve([1,3,4,6]),'natural')
  for (const data of [[2,0,0,4],[0,9,1,8],[3,3,4]]) assert.equal(trendCurve(data),'monotone')
  for (const data of [[0,0,0],[0,0,1],[15,0,0,0]]) assert.equal(trendCurve(data),'monotone')
  assert.equal(trendCurve([1,null,3]),'monotone')
  assert.equal(trendCurve([1,NaN,3]),'monotone')
})
