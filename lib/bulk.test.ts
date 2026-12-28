import assert from 'node:assert/strict'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { eachRecord, inOneRequest } from './bulk.ts'

const row=(n:number)=>({id:`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,name:'Record '+n})

test('one refused record does not stop the others',async()=>{
  const changed:string[]=[]
  const result=await eachRecord([row(1),row(2),row(3),row(3)],async({id,name})=>{
    if (name==='Record 2') return {code:'23503'}
    changed.push(id)
  },{'23503':'It still has tasks.'})
  assert.deepEqual(changed,[row(1).id,row(3).id])
  assert.deepEqual(result,{failed:[row(2).id],error:'It still has tasks.'})
})

test('the change limit leaves the rest selected and untouched',async()=>{
  let calls=0
  const result=await eachRecord([1,2,3,4].map(row),async()=>++calls===2 ? {code:'PT429'} : null)
  assert.equal(calls,2)
  assert.deepEqual(result.failed,[2,3,4].map(n=>row(n).id))
  assert.match(result.error!,/Wait a minute/)
})

test('a selection is one page of real record ids',async()=>{
  const change=async()=>null
  await assert.rejects(eachRecord([],change))
  await assert.rejects(eachRecord([{id:'1 or true',name:''}],change))
  await assert.rejects(eachRecord(Array.from({length:101},(_,n)=>row(n)),change))
  assert.deepEqual(await eachRecord([{id:'42',name:'Log entry'}],change),{failed:[],error:undefined})
})

for (const [name,answer] of Object.entries({
  'a lost connection':()=>{ throw new TypeError('fetch failed') },
  'the time limit':()=>{ throw new DOMException('The operation was aborted due to timeout','TimeoutError') },
  'a gateway page':()=>new Response('<html>Bad gateway</html>',{status:502}),
  'an empty gateway answer':()=>new Response('',{status:504}),
} satisfies Record<string,()=>Response>)) test(name+' is never reported as saved, and the rest is left alone',async()=>{
  let calls=0
  const db=createClient('http://portal.test','key',{global:{fetch:async()=>++calls===2 ? answer() : new Response(null,{status:204})}})
  const result=await eachRecord([1,2,3].map(row),async({id})=>(await db.rpc('change',{id})).error)
  assert.equal(calls,2)
  assert.deepEqual(result.failed,[2,3].map(n=>row(n).id))
  assert.equal(result.unconfirmed,true)
  assert.match(result.error!,/Refresh the list/)
})

test('one request for all: only the refused records stay selected, with the first reason',async()=>{
  const sent:string[]=[]
  const result=await inOneRequest([row(1),row(2),row(3),row(3)],async rows=>{
    sent.push(...rows.map(({id})=>id))
    return {data:[{n:1,code:'42501',message:'no'},{n:2,code:'PT409',message:'late'}],error:null}
  },({code})=>'Reason '+code)
  assert.deepEqual(sent,[1,2,3].map(n=>row(n).id))
  assert.deepEqual(result,{failed:[row(2).id,row(3).id],error:'Reason 42501'})
  assert.deepEqual(await inOneRequest([row(1)],async()=>({data:[],error:null}),()=>''),{failed:[],error:undefined})
})

test('one request for all: a refusal saves nothing, and a lost connection is never reported as saved',async()=>{
  const refused=await inOneRequest([row(1),row(2)],async()=>({data:null,error:{code:'PT429',message:''}}),()=>'Wait a minute.')
  assert.deepEqual(refused,{failed:[row(1).id,row(2).id],error:'Wait a minute.'})
  const db=createClient('http://portal.test','key',{global:{fetch:async()=>{ throw new TypeError('fetch failed') }}})
  const lost=await inOneRequest([row(1),row(2)],()=>db.rpc('change'),()=>'')
  assert.equal(lost.unconfirmed,true)
  assert.deepEqual(lost.failed,[row(1).id,row(2).id])
})
