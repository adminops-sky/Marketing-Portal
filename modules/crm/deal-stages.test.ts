import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { dealChanges, dealStages, dealToWin, sells, sumDeals, type Deal } from './deal-stages.ts'

const deal=(id:string,stage:string,amount:number|null=null,currency:string|null=null)=>({id,name:id,stage,amount,currency,expected:null,closed_at:null,reason:null}) satisfies Deal

test('the stages are the ones the database knows',async()=>{
  const sql=await readFile(new URL('../../supabase/migrations/20261227800000_lead_deals.sql',import.meta.url),'utf8')
  const list=JSON.parse(sql.match(/crm_deal_stages\(\)[^']*set search_path='' as \$\$\s*select '([^']+)'/)![1])
  assert.deepEqual(dealStages.map(stage=>[stage.id,stage.name]),Object.entries(list))
})

test('amounts add up for each currency and deals without one do not count',()=>{
  assert.deepEqual(sumDeals([deal('a','new',10,'EGP'),deal('b','new'),deal('c','won',5,'USD'),deal('d','won',2.5,'EGP')]),[{currency:'EGP',amount:12.5},{currency:'USD',amount:5}])
  assert.deepEqual(sumDeals([]),[])
})

test('Done deal opens the only open deal, a new one, or asks which one',()=>{
  assert.equal(dealToWin([deal('a','lost'),deal('b','proposal')]),'b')
  assert.equal(dealToWin([deal('a','lost')]),'new')
  assert.equal(dealToWin([deal('a','new'),deal('b','proposal')]),undefined)
})

const config={pipelines:[{id:'sale',goal:'sale'},{id:'hand',goal:'handoff'}]} as unknown as Parameters<typeof sells>[1]
test('deals change while the lead is open or won, and never where the pipeline ends with a handoff',()=>{
  const lead={pending:false,owner_id:'x',pipeline:'sale'}
  assert.deepEqual([undefined,'won','lost','handoff'].map(closed=>dealChanges({...lead,closed},config)),[true,true,false,false])
  assert.equal(dealChanges({...lead,pending:true,owner_id:null},config),false)
  assert.equal(dealChanges({...lead,pipeline:'hand'},config),false)
})

test('a lead has deals unless its pipeline ends with a handoff, and keeps the ones it brought',()=>{
  const lead={pending:false,owner_id:'x',legacy:false,pipeline:'sale',deals:[] as Deal[]}
  assert.equal(sells(lead,config),true)
  assert.equal(sells({...lead,pipeline:'hand'},config),false)
  assert.equal(sells({...lead,pipeline:'hand',deals:[deal('a','new')]},config),true)
  assert.equal(sells({...lead,deals:null},config),false)
  assert.equal(sells({...lead,pending:true,owner_id:null},config),false)
})
