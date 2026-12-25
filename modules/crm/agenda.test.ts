import { test } from 'node:test'
import assert from 'node:assert/strict'
import { schedule } from './agenda.ts'
import type { Lead } from './journey.ts'

const now = Date.parse('2027-01-31T23:30:00Z')
const due = '2027-01-31T23:00:00Z'
const lead = {
  id:'a',tasks:[
    {id:'one',kind:'meeting',state:'scheduled',due,ends:'2027-02-01T00:00:00Z'},
    {id:'two',kind:'meeting',state:'scheduled',due,ends:'2027-01-31T23:15:00Z'},
    {id:'three',kind:'meeting',state:'held',due},
    {id:'four',kind:'meeting',state:'no-show',due},
    {id:'five',kind:'meeting',state:'cancelled',due},
    {id:'six',kind:'followup',state:'scheduled',due},
  ],
} as Lead

test('workspace midnight, overlapping meetings and independent contact timers',()=>{
  const list=schedule([{lead,due:{attempt:now,contact:now+1000}}],now,'Africa/Cairo')
  assert.equal(list.length,6)
  assert.ok(list.every(e=>e.day==='2027-02-01'))
  assert.deepEqual(list.map(e=>e.label),['Meeting','Confirm attendance','Feedback due','Follow-up','First attempt','Successful contact'])
  assert.equal(list[0].late,false)
  assert.equal(list[1].late,true)
  assert.equal(list[3].late,true)
  assert.equal(schedule([{lead:{...lead,closed:'won'},due:{attempt:now,contact:now}}],now,'UTC').some(e=>!e.task),false)
})
