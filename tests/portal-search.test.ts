import assert from 'node:assert/strict'
import test from 'node:test'
import { entityResultPath, featureSearchResults, searchCursor, searchRequest } from '../modules/search/contracts.ts'

const workspace = '3364d43b-5c43-4a62-88c3-4a1ce7a6c414'
const id = 'dece6d53-a28b-493f-bf8c-923a0e972c96'

test('a workspace feature alias is searched only in the permitted navigation registry', () => {
  const limited = featureSearchResults('log time',{ workspace,role:'member',features:['time'],googleReports:false })
  assert.equal(limited[0]?.href,'/w/'+workspace+'/operations/time')
  assert.equal(featureSearchResults('workspace roles',{workspace,role:'member',features:['staff'],googleReports:false}).length,0)
  assert.equal(featureSearchResults('Google reports',{workspace,role:'manager',features:['time'],googleReports:false}).length,0)
})

test('search results route to the selected record rather than a possibly unmounted list fragment', () => {
  assert.equal(entityResultPath(workspace,'task',id),'/w/'+workspace+'/operations/tasks?task='+id)
  assert.equal(entityResultPath(workspace,'project',id),'/w/'+workspace+'/operations/projects?project='+id)
  assert.equal(entityResultPath(workspace,'client',id),'/w/'+workspace+'/operations/accounts?account='+id)
})

test('search normalizes input and binds bounded pagination to workspace and category', () => {
  const params = new URLSearchParams({ q:'  Launch   plan  ',kind:'task',workspace })
  const initial = searchRequest(params)
  assert.equal(initial?.term,'Launch plan')
  assert.equal(initial?.offset,0)
  assert.ok(initial)
  const cursor = searchCursor(initial,20)
  assert.ok(cursor)
  params.set('cursor',cursor)
  assert.equal(searchRequest(params)?.offset,20)
  params.set('kind','project')
  assert.equal(searchRequest(params),null)
  assert.equal(searchRequest(new URLSearchParams({q:'x'.repeat(121)})),null)
  assert.equal(searchRequest(new URLSearchParams('q=one&q=two')),null)
  assert.equal(searchRequest(new URLSearchParams({q:'a',kind:'invalid'})),null)
})
