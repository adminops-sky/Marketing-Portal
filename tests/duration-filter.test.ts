import assert from 'node:assert/strict'
import test from 'node:test'
import { durationBounds, durationInSeconds, durationDisplay } from '../modules/workspace/duration-filter.ts'

test('elapsed minutes, hours and days resolve to the same exact stored seconds', () => {
  assert.equal(durationInSeconds('1440','minutes'),86400)
  assert.equal(durationInSeconds('24','hours'),86400)
  assert.equal(durationInSeconds('1','days'),86400)
  assert.equal(durationInSeconds('0.025','hours'),90)
  assert.equal(durationInSeconds('0','minutes'),0)
  assert.deepEqual(durationDisplay(7200,'hours'),{value:'2',approximate:false})
  assert.equal(durationDisplay(66,'hours').approximate,true)
})
test('malformed, nonrepresentable and unsafe precision never silently rounds', () => {
  for (const value of ['-1','NaN','1e3','1.','2,3','Infinity','0.01','999999999999999']) {
    assert.equal(durationInSeconds(value,'minutes'),null,value)
  }
  assert.equal(durationBounds({ duration:'between',unit:'hours',minimum:'2',maximum:'1' }).valid,false)
  assert.equal(durationBounds({ duration:'atLeast',unit:'minutes',minimum:['1','2'] }).valid,false)
})
test('bound comparison semantics distinguish strict and inclusive zero limits', () => {
  assert.deepEqual(durationBounds({ duration:'lessThan',unit:'minutes',maximum:'0' }),{
    valid:true,min:null,max:0,exclusive:true,
  })
  assert.deepEqual(durationBounds({ duration:'atLeast',unit:'hours',minimum:'1' }),{
    valid:true,min:3600,max:null,exclusive:false,
  })
  assert.deepEqual(durationBounds({ duration:'between',unit:'minutes',minimum:'60',maximum:'120' }),{
    valid:true,min:3600,max:7200,exclusive:false,
  })
})

test('a 120-minute threshold keeps its exact value through an approximate display in days', () => {
  const seconds=durationInSeconds('120','minutes')
  assert.equal(seconds,7200)
  const displayed=durationDisplay(seconds!,'days')
  assert.equal(displayed.approximate,true)
  assert.deepEqual(durationBounds({
    duration:'atLeast',unit:'days',minimum:displayed.value,minimumSeconds:'7200',
  }),{valid:true,min:7200,max:null,exclusive:false})
})
