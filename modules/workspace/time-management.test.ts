import assert from 'node:assert/strict'
import test from 'node:test'
import { clientTimePages, timeCapabilities, timeFilters } from './time-management.ts'

// These explicit values must compile; generic fallback inference must not narrow
// a filter's public return type to its default value.
type Filters = ReturnType<typeof timeFilters>
const scopes: Filters['scope'][] = ['mine', 'visible', 'direct', 'review']
const kinds: Filters['kind'][] = ['all', 'task', 'meeting']
const statuses: Filters['status'][] = ['all', 'pending', 'approved', 'returned']
const periods: Filters['period'][] = ['all', 'today', 'week', 'last', '2w', '30']

test('management roles default to shared time while review remains role-restricted', () => {
  for (const role of ['owner', 'md', 'head', 'admin', 'manager', 'lead']) {
    assert.equal(timeFilters({}, role).scope, 'visible')
    const canReview = ['owner', 'md', 'head'].includes(role)
    for (const scope of scopes) {
      assert.equal(timeFilters({scope}, role).scope, scope === 'review' && !canReview ? 'visible' : scope)
    }
    assert.equal(timeFilters({scope: 'unknown'}, role).scope, 'visible')
    assert.equal(timeFilters({scope: ['review']}, role).scope, 'visible')
  }
})

test('personal roles cannot select shared or review scopes', () => {
  for (const role of ['member', 'analyst', 'viewer']) {
    assert.equal(timeFilters({}, role).scope, 'mine')
    for (const scope of scopes) assert.equal(timeFilters({scope}, role).scope, 'mine')
  }
})

test('every supported kind, status and period survives parsing', () => {
  for (const kind of kinds) assert.equal(timeFilters({kind}, 'md').kind, kind)
  for (const status of statuses) assert.equal(timeFilters({status}, 'md').status, status)
  for (const period of periods) assert.equal(timeFilters({period}, 'md').period, period)
  const invalid = timeFilters({kind:'invalid', status:['pending'], period:'invalid', page:'0'}, 'md')
  assert.equal(invalid.kind, 'all')
  assert.equal(invalid.status, 'all')
  assert.equal(invalid.period, 'all')
  assert.equal(invalid.page, 1)
  assert.equal(timeFilters({page:'2'}, 'md').page, 2)
  assert.equal(timeFilters({client:'nobody'}, 'md').client, '')
  assert.equal(timeFilters({client:'3dd34279-7451-4bf9-80fb-04d53061d9f6'}, 'md').client, '3dd34279-7451-4bf9-80fb-04d53061d9f6')
})

test('every page of a client’s time shows the next entries, whatever its size', () => {
  const entries = Array.from({length:260}, (_, n) => n)
  for (const size of [10, 30, 50, 100]) for (let page = 1; (page - 1) * size < entries.length; page++) {
    const {pages, skip} = clientTimePages(page, size)
    const read = pages.flatMap(number => entries.slice((number - 1) * 25, number * 25))
    assert.deepEqual(read.slice(skip, skip + size), entries.slice((page - 1) * size, page * size))
  }
})

test('only a missing capability RPC uses existing section, review and membership limits',()=>{
  for (const code of ['PGRST202','42883']) {
    const result={data:null,error:{code}}
    assert.equal(timeCapabilities(result,true,false,true)?.start,true)
    assert.equal(timeCapabilities(result,false,true,true)?.start,false)
    assert.equal(timeCapabilities(result,false,true,true)?.review,true)
    assert.ok(Object.values(timeCapabilities(result,true,true,false)!).every(value=>!value))
  }
  for (const code of ['42501','PGRST301','57014','']) {
    assert.equal(timeCapabilities({data:null,error:{code}},true,true,true),null)
  }
  const denied={start:false,update:false,remove:false,review:false,note:false}
  assert.equal(timeCapabilities({data:denied,error:null},true,true,true),denied)
  assert.equal(timeCapabilities({data:null,error:null},true,true,true),null)
})
