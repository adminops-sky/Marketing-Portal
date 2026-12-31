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

test('administrator assignments are discoverable only in an authorized workspace', () => {
  for (const role of ['owner','admin'] as const) {
    const context={workspace,role,features:['staff'],googleReports:false} as const
    assert.equal(featureSearchResults('Permission groups',context)[0]?.href,'/w/'+workspace+'/settings/roles')
    assert.equal(featureSearchResults('Departments',context)[0]?.href,'/w/'+workspace+'/settings/team/departments')
    assert.equal(featureSearchResults('Administrator assignments',{...context,features:[]}).length,0)
    assert.equal(featureSearchResults('Permission groups',{...context,role:'member'}).length,0)
  }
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
  assert.equal(initial?.after,undefined)
  assert.ok(initial)
  const anchor={rank:1,title:'Launch plan 👋',kind:'task' as const,id}
  const cursor = searchCursor(initial,anchor)
  assert.ok(cursor)
  params.set('cursor',cursor)
  assert.deepEqual(searchRequest(params)?.after,anchor)
  params.set('limit','1')
  assert.equal(searchRequest(params),null)
  params.delete('limit')
  params.set('cursor',searchCursor(initial,{...anchor,rank:5})!)
  assert.equal(searchRequest(params),null)
  params.set('cursor',searchCursor(initial,{...anchor,kind:'project'})!)
  assert.equal(searchRequest(params),null)
  params.set('cursor',searchCursor(initial,20)!)
  assert.equal(searchRequest(params)?.after,20)
  assert.equal(searchCursor(initial,1001),undefined)
  params.set('cursor',cursor)
  params.set('kind','project')
  assert.equal(searchRequest(params),null)
  assert.equal(searchRequest(new URLSearchParams({q:'x'.repeat(121)})),null)
  // Hidden direction marks are dropped, joined emoji stay whole, and control characters are refused.
  assert.equal(searchRequest(new URLSearchParams({q:'\u200f\u202aشركة النور\u202c'}))?.term,'شركة النور')
  assert.equal(searchRequest(new URLSearchParams({q:'Team \u{1f468}\u200d\u{1f469}'}))?.term,'Team \u{1f468}\u200d\u{1f469}')
  assert.equal(searchRequest(new URLSearchParams({q:'a\u0007b'})),null)
  assert.equal(searchRequest(new URLSearchParams('q=one&q=two')),null)
  assert.equal(searchRequest(new URLSearchParams({q:'a',kind:'invalid'})),null)
})
