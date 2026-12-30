import assert from 'node:assert/strict'
import test from 'node:test'
import { aiStanding, collectorStanding, googleStanding, socialStanding } from './standing.ts'

const google={ready:true,enabled:true,status:'connected',mappings:[{status:'ready'}]} as const

test('a service nobody started is never counted as needing input',()=>{
  assert.equal(googleStanding({...google,status:'disconnected',mappings:[]}).tone,'off')
  assert.equal(aiStanding({active:'gemini',keys:new Set(),collecting:false}).tone,'off')
  assert.equal(aiStanding({active:'off',keys:new Set(),collecting:true}).tone,'off')
  assert.equal(collectorStanding(false,0).tone,'off')
  assert.equal(socialStanding([]).tone,'off')
})

test('something that was started and is stuck needs input',()=>{
  assert.equal(googleStanding({...google,status:'permission'}).tone,'need')
  assert.equal(googleStanding({...google,status:'disconnected'}).tone,'need')
  assert.deepEqual(googleStanding({...google,mappings:[{status:'ready'},{status:'permission'}]}),{tone:'need',label:'Permission required'})
  assert.equal(aiStanding({active:'gemini',keys:new Set(['openai']),collecting:true}).tone,'need')
  assert.equal(aiStanding({active:'openai',keys:new Set(),collecting:false}).tone,'need')
  assert.equal(socialStanding([{status:'current'},{status:'access'}]).tone,'need')
  assert.equal(socialStanding([],'access').tone,'need')
  const now=Date.parse('2026-12-29T10:00:00Z')
  assert.equal(socialStanding([{status:'current',last_success_at:'2026-12-27T20:00:00Z'}],undefined,now).tone,'need')
})

test('what works, what is paused and what waits for the server are not counted',()=>{
  assert.equal(googleStanding(google).tone,'ok')
  assert.equal(googleStanding({...google,ready:false}).tone,'wait')
  // Reports that are switched off ask for nothing, and a failed sync runs again by itself.
  for (const status of ['disconnected','permission'] as const) assert.equal(googleStanding({...google,enabled:false,status}).tone,'off')
  assert.equal(googleStanding({...google,enabled:false,mappings:[{status:'permission'}]}).tone,'ok')
  assert.equal(googleStanding({...google,mappings:[{status:'failed'},{status:'delayed'}]}).tone,'ok')
  assert.equal(collectorStanding(true,0).tone,'paused')
  assert.equal(collectorStanding(true,5).tone,'ok')
  assert.equal(socialStanding(null).tone,'off')
  assert.equal(socialStanding([{status:'current'}]).label,'1 account')
  const now=Date.parse('2026-12-29T10:00:00Z')
  assert.equal(socialStanding([{status:'current',last_success_at:'2026-12-28T23:00:00Z'}],undefined,now).tone,'ok')
  // Somebody paused it, so old figures are no surprise. A new account waits for its first run.
  assert.equal(socialStanding([{status:'paused',last_success_at:'2026-12-01T00:00:00Z'}],undefined,now).tone,'ok')
  assert.equal(socialStanding([{status:'ready',last_success_at:null}],undefined,now).tone,'wait')
  // The person behind it left, and anybody who manages accounts can go on.
  assert.deepEqual(socialStanding([{status:'sponsor'}]),{tone:'need',label:'Choose Refresh in Company Portfolio'})
})
