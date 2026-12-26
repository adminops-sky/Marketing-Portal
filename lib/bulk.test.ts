import assert from 'node:assert/strict'
import test from 'node:test'
import { eachRecord } from './bulk.ts'

const row=(n:number)=>({id:`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,name:'Record '+n})

test('one refused record does not stop the others',async()=>{
  const changed:string[]=[]
  const result=await eachRecord([row(1),row(2),row(3),row(3)],async({id,name})=>{
    if (name==='Record 2') return '23503'
    changed.push(id)
  },{'23503':'It still has tasks.'})
  assert.deepEqual(changed,[row(1).id,row(3).id])
  assert.deepEqual(result,{failed:[row(2).id],error:'It still has tasks.'})
})

test('the change limit leaves the rest selected and untouched',async()=>{
  let calls=0
  const result=await eachRecord([1,2,3,4].map(row),async()=>++calls===2 ? 'PT429' : undefined)
  assert.equal(calls,2)
  assert.deepEqual(result.failed,[2,3,4].map(n=>row(n).id))
  assert.match(result.error!,/Wait a minute/)
})

test('a selection is one page of real record ids',async()=>{
  const change=async()=>undefined
  await assert.rejects(eachRecord([],change))
  await assert.rejects(eachRecord([{id:'1 or true',name:''}],change))
  await assert.rejects(eachRecord(Array.from({length:101},(_,n)=>row(n)),change))
  assert.deepEqual(await eachRecord([{id:'42',name:'Log entry'}],change),{failed:[],error:undefined})
})
