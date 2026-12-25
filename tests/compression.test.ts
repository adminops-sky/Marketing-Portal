import assert from 'node:assert/strict'
import test from 'node:test'
import { privateJson } from '../lib/private-json.ts'

test('private JSON stays readable at any size without an application encoding header',async()=>{
  for(const size of [0,1,150]) {
    const data={records:Array(size).fill('Search result · القاهرة')}
    const response=privateJson(data)
    assert.equal(response.headers.get('content-encoding'),null)
    assert.equal(response.headers.get('cache-control'),'private, no-store')
    assert.deepEqual(await response.json(),data)
  }
})
