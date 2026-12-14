import assert from 'node:assert/strict'
import test from 'node:test'
import { loggedTime,loggedUnit } from '../modules/workspace/logged-time.ts'

test('zero, missing data and mixed elapsed days stay distinct',()=>{
  assert.equal(loggedTime(0,'auto').label,'0 min')
  assert.equal(loggedTime(0,'hours').label,'0 h')
  assert.equal(loggedTime(0,'days').label,'0 d')
  assert.equal(loggedTime(1500,'auto').label,'25 m')
  assert.equal(loggedTime(5400,'auto').label,'1 h 30 m')
  assert.equal(loggedTime(26*3600,'auto').label,'1 d 2 h')
  assert.equal(loggedTime(null,'auto').label,'Unavailable')
})

test('display units preserve positive time and expose exact rounded values',()=>{
  assert.equal(loggedTime(5400,'minutes').label,'90 min')
  assert.equal(loggedTime(5400,'hours').label,'1.5 h')
  assert.equal(loggedTime(5400,'days').label,'0.0625 d')
  assert.deepEqual(loggedTime(1,'days'),{label:'0.000012 d',exact:'1 s'})
  assert.equal(loggedUnit('invalid'),'auto')
})
