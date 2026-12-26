import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TimeLimitError, withTimeLimit } from './time-limit.ts'

test('a slow request stops the wait, a fast one passes through, and a late failure stays handled',async()=>{
  const unhandled:unknown[]=[]
  const note=(reason:unknown)=>{unhandled.push(reason)}
  process.on('unhandledRejection',note)
  try {
    assert.equal(await withTimeLimit(50,Promise.resolve('ok')),'ok')
    await assert.rejects(withTimeLimit(50,Promise.reject(new Error('offline'))),/offline/)
    const late=new Promise((_,reject)=>setTimeout(()=>reject(new Error('late')),20))
    await assert.rejects(withTimeLimit(5,late),TimeLimitError)
    await new Promise(resolve=>setTimeout(resolve,40))
    assert.deepEqual(unhandled,[])
  } finally {process.off('unhandledRejection',note)}
})
