import assert from 'node:assert/strict'
import { test } from 'node:test'
import { refreshPage } from './page-refresh.ts'

test('a page that was just loaded or refreshed is not loaded again',()=>{
  let loads=0
  const router={refresh:()=>{ loads++ }}
  const start=Date.now()
  refreshPage(router,60_000,start+59_000)
  assert.equal(loads,0,'the page itself was loaded less than a minute ago')
  refreshPage(router,60_000,start+61_000)
  refreshPage(router,60_000,start+62_000)
  assert.equal(loads,1)
  // Two parts of one page can ask at the same moment. The second one is already answered.
  refreshPage(router,1000,start+61_500)
  assert.equal(loads,1)
  refreshPage(router,1000,start+63_000)
  assert.equal(loads,2)
  refreshPage(router,0,start+63_000)
  assert.equal(loads,3,'waiting for approval always asks')
})
