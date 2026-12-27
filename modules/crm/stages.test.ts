import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { moveBlock, type Config, type Lead } from './journey.ts'
import { byPhase, leadStages, phaseOf } from './stages.ts'

test('new pipelines use the stage list the database gives new workspaces', () => {
  const sql=readFileSync('supabase/migrations/20261226110000_crm_lead_stages.sql','utf8')
  const list=JSON.parse(sql.match(/select '(\[[\s\S]+?\])'::jsonb/)![1])
  assert.deepEqual(leadStages.map(({id,name,phase,color})=>({id,name,phase,color})),list)
  assert.equal(new Set(leadStages.map(stage=>stage.id)).size,21)
})

test('stages without a recorded phase still have one', () => {
  const stages=[{id:'new',name:'New',color:'#000'},{id:'call',name:'Call',color:'#000'},{id:'qualified',name:'Ok',color:'#000'}]
  assert.deepEqual(stages.map(phaseOf),['new','working','qualified'])
  assert.deepEqual(byPhase(stages).map(group=>group.phase),['new','working','qualified'])
})

test('a move stops where the agent must add something first', () => {
  const config={method:'manual',fields:[{id:'budget',label:'Budget',section:'A',type:'number',target:'lead',required:true}],
    pipelines:[{id:'sales',name:'Sales',goal:'both',stages:leadStages}]} as unknown as Config
  const lead={pipeline:'sales',stage:'new',fields:{}} as unknown as Lead
  assert.equal(moveBlock(lead,config,'working'),undefined)
  assert.equal(moveBlock(lead,config,'trash'),undefined)
  assert.equal(moveBlock(lead,config,'meeting'),'Details')
  assert.equal(moveBlock({...lead,qualified_at:'2026-01-01'},config,'meeting'),undefined)
  assert.equal(moveBlock({...lead,fields:{budget:5}},config,'meeting'),undefined)
  assert.equal(moveBlock({...lead,fields:{budget:5}},{...config,method:'ai'},'meeting'),'Review')
  assert.equal(moveBlock(lead,config,'won'),'Deals')
  // A pipeline that ends with a handoff has no deals, so this leads to the handoff under Details.
  assert.equal(moveBlock(lead,{...config,pipelines:config.pipelines.map(p=>({...p,goal:'handoff' as const}))},'won'),'Review')
})
