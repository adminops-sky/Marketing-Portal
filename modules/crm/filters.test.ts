import test from 'node:test'
import assert from 'node:assert/strict'
import { describeRange, filterQuery, formFilter, readFilter, shortNumber } from './filters.ts'

test('filters survive the address and ignore unknown or repeated values',()=>{
  const filter={q:'camera & lens',view:'untouched',received:'2026-01-01..2026-01-31'}
  assert.deepEqual(readFilter(Object.fromEntries(new URLSearchParams(filterQuery(filter,2,'id')))),filter)
  assert.deepEqual(readFilter({q:['a','b'],lead:'id',p:'1',team:'  '}),{})
  assert.deepEqual(readFilter({view:'overdue'}),{},'an old link to a removed view opens the full list')
  assert.equal(filterQuery({}),'')
  assert.equal(filterQuery(readFilter({q:'a',size:'100',p:'3'})),'?q=a&size=100','a changed filter keeps the size and drops the page')
  assert.deepEqual(readFilter({size:'5000'}),{})
  assert.deepEqual(readFilter({as:'board'}),{as:'board'})
  assert.deepEqual(readFilter({as:'meetings',on:'2026-12-01'}),{as:'meetings',on:'2026-12-01'})
  assert.deepEqual(readFilter({as:'cards'}),{},'other drawings do not exist')
  const client='3dd34279-7451-4bf9-80fb-04d53061d9f6'
  assert.equal(filterQuery(readFilter({client,state:'open'})),'?state=open&client='+client)
  for (const value of ['acme',client.toUpperCase(),client+'0',[client]]) assert.deepEqual(readFilter({client:value}),{},'the database refuses anything but an id')
})

test('only a search that is part of a phone number explains the 9 digits',()=>{
  for (const term of ['0100','+20 (10) 123','12345678']) assert.match(shortNumber(term),/at least 9 digits/)
  for (const term of [undefined,'','- ','Mona','Tower 12','123456789','+20 101 234 567']) assert.equal(shortNumber(term),'')
})

test('date pairs become one inclusive range',()=>{
  const form=new FormData()
  for (const [key,value] of [['received.from','2026-01-01'],['received.to',''],['closed.from',''],['closed.to',''],['stage','new'],['meeting','next7']]) form.set(key,value)
  for (const [key,value] of [['has','late'],['has','no_deals'],['rating','hot'],['rating','none'],['tag','VIP'],['tag','New Cairo']]) form.append(key,value)
  assert.deepEqual(formFilter(form),{stage:'new',received:'2026-01-01..',meeting:'next7',has:'late,no_deals',rating:'hot,none',tag:'VIP,New Cairo'})
  assert.equal(describeRange('next7'),'next 7 days')
  assert.equal(describeRange('2026-01-01..'),'from 1 Jan 2026')
  assert.equal(describeRange('2026-01-01..2026-01-01'),'1 Jan 2026')
})
