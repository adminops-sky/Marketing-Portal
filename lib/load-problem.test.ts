import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadProblem } from './load-problem.ts'

test('database failures keep their real cause',()=>{
  assert.equal(loadProblem({code:'PGRST202',message:'Could not find the function public.crm_find'}),'setup')
  assert.equal(loadProblem({code:'23514',message:'check violation'}),'setup')
  assert.equal(loadProblem({code:'42501',message:'permission denied'}),'access')
  assert.equal(loadProblem({code:'57014',message:'canceling statement due to statement timeout'}),'slow')
  assert.equal(loadProblem({code:'',message:'TimeoutError: The operation was aborted due to timeout'}),'slow')
  assert.equal(loadProblem({code:'XX000',message:'boom'}),'failed')
  assert.equal(loadProblem(null),'empty')
})
