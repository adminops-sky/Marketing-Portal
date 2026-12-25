import test from 'node:test'
import assert from 'node:assert/strict'
import { describeRange, filterQuery, formFilter, readFilter } from './filters.ts'

test('filters survive the address and ignore unknown or repeated values',()=>{
  const filter={q:'camera & lens',view:'overdue',received:'2026-01-01..2026-01-31'}
  assert.deepEqual(readFilter(Object.fromEntries(new URLSearchParams(filterQuery(filter,2,'id')))),filter)
  assert.deepEqual(readFilter({q:['a','b'],lead:'id',p:'1',team:'  '}),{})
  assert.equal(filterQuery({}),'')
})

test('date pairs become one inclusive range',()=>{
  const form=new FormData()
  for (const [key,value] of [['received.from','2026-01-01'],['received.to',''],['closed.from',''],['closed.to',''],['stage','new'],['meeting','next7']]) form.set(key,value)
  assert.deepEqual(formFilter(form),{stage:'new',received:'2026-01-01..',meeting:'next7'})
  assert.equal(describeRange('next7'),'next 7 days')
  assert.equal(describeRange('2026-01-01..'),'from 1 Jan 2026')
  assert.equal(describeRange('2026-01-01..2026-01-01'),'1 Jan 2026')
})
